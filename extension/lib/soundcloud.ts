import type {
  SoundCloudAuthState,
  SoundCloudChartsResult,
  SoundCloudComment,
  SoundCloudCommentsResult,
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudResolved,
  SoundCloudSearchKind,
  SoundCloudSearchResults,
  SoundCloudSelection,
  SoundCloudStream,
  SoundCloudStreamFeedResult,
  SoundCloudStreamFormat,
  SoundCloudTrack,
  SoundCloudUser,
  SoundCloudUsersPage,
} from '@bitchord/shared/bridge';
import { installSoundCloudFetchRule } from './rules';

const API_BASE = 'https://api-v2.soundcloud.com';
const ALLOWED_API_HOST = 'api-v2.soundcloud.com';
const ALLOWED_TRANSCODING_HOSTS = new Set<string>([ALLOWED_API_HOST]);
const WEB_BASE = 'https://soundcloud.com';
const STORAGE_CLIENT_ID = 'soundcloud.clientId';
const STORAGE_CONNECTED = 'soundcloud.connected';
/**
 * SECURITY NOTE: In browser extensions there is no OS keychain API (like Electron's
 * safeStorage), so `browser.storage.local` holds a copy scoped to the extension origin.
 * On desktop, Chromium's cookie jar is the authoritative session store and `safeStorage`
 * would only be needed if persisting tokens outside the cookie jar. Whenever the browser
 * `oauth_token` cookie disappears, `forgetCookieSession()` clears this key immediately.
 */
const STORAGE_OAUTH_TOKEN = 'soundcloud.oauthToken';
const STORAGE_CACHED_USER = 'soundcloud.user';
const CLIENT_ID_TTL_MS = 6 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

export function parseAllowedApiUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== ALLOWED_API_HOST) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeApiCursor(raw: string | null | undefined): string | null {
  return parseAllowedApiUrl(raw)?.toString() ?? null;
}

function nextApiCursor(
  rawItems: readonly unknown[] | undefined,
  rawNextHref: string | null | undefined,
  currentCursor: string | null,
): string | null {
  if (!rawItems || rawItems.length === 0) return null;
  const candidate = normalizeApiCursor(rawNextHref);
  if (!candidate || candidate === currentCursor) return null;
  return candidate;
}

export function isAllowedTranscodingUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (!ALLOWED_TRANSCODING_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.port && parsed.port !== '443') return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

export class SoundCloudAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SoundCloudAuthError';
  }
}

export class SoundCloudOutcomeUnknownError extends Error {
  constructor(message = 'SoundCloud request outcome is unknown — verify before retrying') {
    super(message);
    this.name = 'SoundCloudOutcomeUnknownError';
  }
}

export class SoundCloudChallengeError extends Error {
  readonly challengeUrl: string;

  constructor(message: string, challengeUrl: string) {
    super(message);
    this.name = 'SoundCloudChallengeError';
    this.challengeUrl = challengeUrl;
  }
}

export interface WebRequestInput {
  method: 'GET' | 'PUT' | 'POST' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  body?: string;
  /** Maximum total wall-clock budget (queue wait + page ready + request) in ms. */
  timeoutMs?: number;
}

export interface WebRequestResponse {
  status: number;
  body: string;
  /** Set when the executor proves the request was never transmitted and fallback fetch is allowed. */
  notSent?: boolean;
  /** Set when the request's timeout budget expired before transmission (must NOT fall back to fetch). */
  abortedBeforeSend?: boolean;
}

export type WebRequestExecutor = (request: WebRequestInput) => Promise<WebRequestResponse | null>;
export type SessionRefresher = (staleToken: string | null) => Promise<string | null>;

let webRequestExecutor: WebRequestExecutor | null = null;
let sessionRefresher: SessionRefresher | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let refreshCooldownUntilMs = 0;

const TOKEN_REFRESH_BUFFER_MS = 10 * 60_000;
const TOKEN_BACKGROUND_BUFFER_MS = 2 * 60 * 60_000;
const REFRESH_COOLDOWN_MS = 5 * 60_000;

/**
 * Registers an optional browser-page executor (used by the desktop app) so
 * authenticated write requests run inside a real `https://soundcloud.com/`
 * window with genuine browser headers and cookies.
 */
export function setWebRequestExecutor(executor: WebRequestExecutor | null): void {
  webRequestExecutor = executor;
}

/**
 * Registers an optional session refresher (used by the desktop app) that lets
 * SoundCloud's own first-party web session rotate an expiring `oauth_token` JWT.
 */
export function setSessionRefresher(refresher: SessionRefresher | null): void {
  sessionRefresher = refresher;
  refreshCooldownUntilMs = 0;
  refreshInFlight = null;
}

function decodeBase64Url(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    if (typeof atob === 'function') return atob(padded);
    return Buffer.from(padded, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

/** Reads the standard `exp` claim from a JWT access token in milliseconds, or `null` for opaque tokens. */
export function parseJwtExpiryMs(rawToken: string | null | undefined): number | null {
  const token = normalizeOAuthToken(rawToken);
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function isTokenExpiredOrExpiring(
  rawToken: string | null | undefined,
  bufferMs = TOKEN_REFRESH_BUFFER_MS,
): boolean {
  const expMs = parseJwtExpiryMs(rawToken);
  if (expMs === null) return false;
  return expMs - bufferMs <= Date.now();
}

async function tryRefreshSession(staleToken: string | null, bypassCooldown = false): Promise<string | null> {
  if (!sessionRefresher) return null;
  if (!bypassCooldown && Date.now() < refreshCooldownUntilMs) return null;
  if (refreshInFlight) return refreshInFlight;

  const refresher = sessionRefresher;
  refreshInFlight = (async () => {
    try {
      const candidate = normalizeOAuthToken(await refresher(staleToken));
      if (!candidate || candidate === staleToken || isTokenExpiredOrExpiring(candidate, 0)) {
        refreshCooldownUntilMs = Date.now() + REFRESH_COOLDOWN_MS;
        return null;
      }
      refreshCooldownUntilMs = 0;
      await saveToken(candidate);
      invalidateSession();
      return candidate;
    } catch {
      refreshCooldownUntilMs = Date.now() + REFRESH_COOLDOWN_MS;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

interface RawUser {
  id?: number | string;
  username?: string;
  full_name?: string;
  permalink?: string;
  permalink_url?: string;
  avatar_url?: string | null;
  followers_count?: number;
  followings_count?: number;
  track_count?: number;
  likes_count?: number;
  description?: string | null;
  verified?: boolean;
  city?: string | null;
  country_code?: string | null;
}

interface RawPublisherMetadata {
  artist?: string | null;
  album_title?: string | null;
  release_title?: string | null;
  writer_composer?: string | null;
  isrc?: string | null;
  p_line?: string | null;
  c_line?: string | null;
  upc_or_ean?: string | null;
  publisher?: string | null;
  explicit?: boolean;
}

interface RawTranscoding {
  url?: string;
  preset?: string;
  snipped?: boolean;
  format?: { protocol?: string; mime_type?: string };
}

interface RawTrack {
  id?: number | string;
  kind?: string;
  title?: string;
  artwork_url?: string | null;
  duration?: number;
  permalink_url?: string | null;
  genre?: string | null;
  playback_count?: number;
  likes_count?: number;
  reposts_count?: number;
  comment_count?: number;
  tag_list?: string | null;
  license?: string | null;
  release_date?: string | null;
  display_date?: string | null;
  created_at?: string | null;
  last_modified?: string | null;
  description?: string | null;
  label_name?: string | null;
  bpm?: number | null;
  key_signature?: string | null;
  purchase_url?: string | null;
  purchase_title?: string | null;
  sharing?: string | null;
  downloadable?: boolean;
  commentable?: boolean;
  waveform_url?: string | null;
  snipped?: boolean;
  policy?: string | null;
  track_authorization?: string;
  publisher_metadata?: RawPublisherMetadata | null;
  user?: RawUser;
  media?: { transcodings?: RawTranscoding[] };
}

interface RawPlaylist {
  id?: number | string;
  urn?: string;
  kind?: string;
  title?: string;
  short_title?: string | null;
  artwork_url?: string | null;
  calculated_artwork_url?: string | null;
  track_count?: number;
  permalink_url?: string | null;
  is_album?: boolean;
  description?: string | null;
  short_description?: string | null;
  sharing?: string | null;
  likes_count?: number;
  reposts_count?: number;
  release_date?: string | null;
  display_date?: string | null;
  created_at?: string | null;
  set_type?: string | null;
  user?: RawUser;
  tracks?: RawTrack[];
}

interface CachedClientId {
  value: string;
  fetchedAt: number;
}

const LIBRARY_STATE_TTL_MS = 30_000;
let cachedClientId: CachedClientId | null = null;
let clientIdPromise: Promise<string> | null = null;
let cachedUser: SoundCloudAuthState['user'] | undefined;
let cachedLibraryState: { value: SoundCloudLibraryState; fetchedAt: number; userId: string } | null = null;
let cachedStreamFollowings: { ids: Set<string>; fetchedAt: number; userId: string } | null = null;

export function isSessionCookie(cookie: Browser.cookies.Cookie): boolean {
  return cookie.name === 'oauth_token' && /(^|\.)soundcloud\.com$/i.test(cookie.domain);
}

export function invalidateSession(): void {
  cachedUser = undefined;
  cachedLibraryState = null;
  cachedStreamFollowings = null;
}

async function readSavedToken(): Promise<string | null> {
  const data = await browser.storage.local.get(STORAGE_OAUTH_TOKEN).catch(() => ({} as Record<string, unknown>));
  return normalizeOAuthToken(typeof data[STORAGE_OAUTH_TOKEN] === 'string' ? data[STORAGE_OAUTH_TOKEN] : null);
}

async function saveToken(token: string | null): Promise<void> {
  if (token) {
    await browser.storage.local.set({ [STORAGE_OAUTH_TOKEN]: token }).catch(() => {});
    return;
  }
  const storage = browser.storage.local as typeof browser.storage.local & {
    remove?: (keys: string | string[]) => Promise<void>;
  };
  if (typeof storage.remove === 'function') {
    await storage.remove(STORAGE_OAUTH_TOKEN).catch(() => {});
  } else {
    await browser.storage.local.set({ [STORAGE_OAUTH_TOKEN]: null }).catch(() => {});
  }
}

async function readSavedUser(): Promise<SoundCloudAuthState['user']> {
  const data = await browser.storage.local.get(STORAGE_CACHED_USER).catch(() => ({} as Record<string, unknown>));
  const raw = data[STORAGE_CACHED_USER] as SoundCloudAuthState['user'] | undefined | null;
  if (!raw || typeof raw !== 'object' || !raw.id || !raw.name) return null;
  return raw;
}

async function saveUser(user: SoundCloudAuthState['user']): Promise<void> {
  if (user) {
    await browser.storage.local.set({ [STORAGE_CACHED_USER]: user }).catch(() => {});
    return;
  }
  const storage = browser.storage.local as typeof browser.storage.local & {
    remove?: (keys: string | string[]) => Promise<void>;
  };
  if (typeof storage.remove === 'function') {
    await storage.remove(STORAGE_CACHED_USER).catch(() => {});
  } else {
    await browser.storage.local.set({ [STORAGE_CACHED_USER]: null }).catch(() => {});
  }
}

/** Clears the persisted token and cached profile when the browser `oauth_token` cookie is removed. */
export async function forgetCookieSession(): Promise<void> {
  invalidateSession();
  await saveToken(null);
  await saveUser(null);
}

/** Saves an updated SoundCloud `oauth_token` cookie value for persistent sign-in. */
export async function rememberCookieToken(raw: string | null | undefined): Promise<void> {
  const token = normalizeOAuthToken(raw);
  if (!token) {
    await forgetCookieSession();
    return;
  }
  const previous = await readSavedToken();
  await saveToken(token);
  if (previous && previous !== token) {
    invalidateSession();
    await saveUser(null);
  }
}

/** Reconciles stored auth state with the live browser `oauth_token` cookie jar. */
export async function syncCookieSession(): Promise<SoundCloudAuthState> {
  const liveToken = await oauthCookie();
  if (liveToken) {
    await rememberCookieToken(liveToken);
  } else {
    await forgetCookieSession();
  }
  return authState();
}

function invalidateLibraryCache(): void {
  cachedLibraryState = null;
  cachedStreamFollowings = null;
}

/** Upgrades SoundCloud's `-large` artwork/avatar URL to 500x500 when available. */
export function upgradeArtwork(url: string | null | undefined): string | null {
  if (!url) return null;
  const https = url.replace(/^http:\/\//i, 'https://');
  if (https.includes('default_avatar')) return https;
  return https.replace(/-large(\.[a-z0-9]+)(\?.*)?$/i, '-t500x500$1$2');
}

function mapUser(raw: RawUser | undefined | null): SoundCloudUser {
  const id = String(raw?.id ?? '');
  return {
    id,
    name: raw?.username?.trim() || raw?.permalink?.trim() || 'SoundCloud User',
    handle: raw?.permalink?.trim() || id,
    avatarUrl: upgradeArtwork(raw?.avatar_url),
    followersCount: typeof raw?.followers_count === 'number' ? raw.followers_count : null,
    followingsCount: typeof raw?.followings_count === 'number' ? raw.followings_count : null,
    trackCount: typeof raw?.track_count === 'number' ? raw.track_count : null,
    likesCount: typeof raw?.likes_count === 'number' ? raw.likes_count : null,
    description: raw?.description?.trim() || null,
    permalinkUrl: raw?.permalink_url ?? null,
  };
}

function mapTrack(raw: RawTrack | undefined | null): SoundCloudTrack | null {
  if (!raw?.id || !raw.title) return null;
  const artist =
    raw.publisher_metadata?.artist?.trim() ||
    raw.user?.username?.trim() ||
    raw.user?.permalink?.trim() ||
    'SoundCloud';
  const transcodings = raw.media?.transcodings ?? [];
  const playableTranscodings = transcodings.filter(
    (t) => Boolean(t.url) && (t.format?.protocol === 'hls' || t.format?.protocol === 'progressive'),
  );
  const hasFull =
    playableTranscodings.some((t) => !t.snipped) || transcodings.some((t) => !t.snipped && Boolean(t.url));
  const snipped = raw.snipped === true || raw.policy === 'SNIP' || (transcodings.length > 0 && !hasFull);
  const rawPurchase = raw.purchase_url?.trim() || null;
  const purchaseUrl = rawPurchase && /^https?:\/\//i.test(rawPurchase) ? rawPurchase : null;
  const pm = raw.publisher_metadata;
  const publisherMetadata = pm
    ? {
        artist: pm.artist?.trim() || null,
        albumTitle: pm.album_title?.trim() || null,
        releaseTitle: pm.release_title?.trim() || null,
        writerComposer: pm.writer_composer?.trim() || null,
        isrc: pm.isrc?.trim() || null,
        pLine: pm.p_line?.trim() || null,
        cLine: pm.c_line?.trim() || null,
        upcOrEan: pm.upc_or_ean?.trim() || null,
        publisher: pm.publisher?.trim() || null,
        explicit: pm.explicit === true,
      }
    : null;
  const hasPublisherMetadata = Boolean(
    publisherMetadata &&
      (publisherMetadata.artist ||
        publisherMetadata.albumTitle ||
        publisherMetadata.releaseTitle ||
        publisherMetadata.writerComposer ||
        publisherMetadata.isrc ||
        publisherMetadata.pLine ||
        publisherMetadata.cLine ||
        publisherMetadata.upcOrEan ||
        publisherMetadata.publisher ||
        publisherMetadata.explicit),
  );
  const uploaderName = raw.user?.username?.trim() || raw.user?.full_name?.trim() || null;
  const sharing = raw.sharing === 'private' ? 'private' : raw.sharing === 'public' ? 'public' : null;
  return {
    id: String(raw.id),
    title: raw.title.trim(),
    artist,
    artistId: raw.user?.id != null ? String(raw.user.id) : null,
    artistAvatarUrl: upgradeArtwork(raw.user?.avatar_url),
    artworkUrl: upgradeArtwork(raw.artwork_url) ?? upgradeArtwork(raw.user?.avatar_url),
    durationSec: typeof raw.duration === 'number' && raw.duration > 0 ? Math.round(raw.duration / 1000) : null,
    permalinkUrl: raw.permalink_url ?? null,
    genre: raw.genre?.trim() || null,
    playbackCount: typeof raw.playback_count === 'number' ? raw.playback_count : null,
    snipped,
    tagList: raw.tag_list?.trim() || null,
    license: raw.license?.trim() || null,
    releaseDate: raw.release_date?.trim() || raw.display_date?.trim() || raw.created_at?.trim() || null,
    displayDate: raw.display_date?.trim() || null,
    createdAt: raw.created_at?.trim() || null,
    lastModified: raw.last_modified?.trim() || null,
    likesCount: typeof raw.likes_count === 'number' ? raw.likes_count : null,
    repostsCount: typeof raw.reposts_count === 'number' ? raw.reposts_count : null,
    commentCount: typeof raw.comment_count === 'number' ? raw.comment_count : null,
    description: raw.description?.trim() || null,
    labelName: raw.label_name?.trim() || null,
    bpm: typeof raw.bpm === 'number' && raw.bpm > 0 ? raw.bpm : null,
    keySignature: raw.key_signature?.trim() || null,
    purchaseUrl,
    purchaseTitle: raw.purchase_title?.trim() || null,
    sharing,
    downloadable: raw.downloadable === true,
    commentable: typeof raw.commentable === 'boolean' ? raw.commentable : null,
    uploaderName,
    artistHandle: raw.user?.permalink?.trim() || null,
    artistVerified: raw.user?.verified === true,
    artistFollowersCount: typeof raw.user?.followers_count === 'number' ? raw.user.followers_count : null,
    artistCity: raw.user?.city?.trim() || null,
    artistCountryCode: raw.user?.country_code?.trim() || null,
    publisherMetadata: hasPublisherMetadata ? publisherMetadata : null,
    waveformUrl: raw.waveform_url?.trim() || null,
  };
}

function isSystemPlaylistId(playlistId: string): boolean {
  return playlistId.startsWith('soundcloud:system-playlists:') || playlistId.includes(':system-playlists:');
}

function firstRawTrackArtwork(rawTracks: RawTrack[] | undefined): string | null {
  for (const t of rawTracks ?? []) {
    const art = upgradeArtwork(t.artwork_url);
    if (art) return art;
  }
  return null;
}

function playlistArtwork(
  raw: RawPlaylist | undefined | null,
  hydratedTracks?: SoundCloudTrack[],
): string | null {
  return (
    upgradeArtwork(raw?.artwork_url) ??
    upgradeArtwork(raw?.calculated_artwork_url) ??
    hydratedTracks?.find((t) => t.artworkUrl)?.artworkUrl ??
    firstRawTrackArtwork(raw?.tracks) ??
    upgradeArtwork(raw?.user?.avatar_url)
  );
}

function mapPlaylist(raw: RawPlaylist | undefined | null, includeTracks = false): SoundCloudPlaylist | null {
  const id = raw?.id ?? raw?.urn;
  const title = (raw?.title ?? raw?.short_title ?? '').trim();
  if (!id || !title) return null;
  const tracks = includeTracks
    ? (raw?.tracks ?? []).map(mapTrack).filter((t): t is SoundCloudTrack => t !== null)
    : undefined;
  const sharing = raw?.sharing === 'private' ? 'private' : raw?.sharing === 'public' ? 'public' : null;
  const isSystem = raw?.kind === 'system-playlist' || isSystemPlaylistId(String(id));
  return {
    id: String(id),
    title,
    owner: raw?.user?.username?.trim() || raw?.user?.permalink?.trim() || (isSystem ? 'SoundCloud' : null),
    ownerId: raw?.user?.id != null ? String(raw.user.id) : null,
    artworkUrl: playlistArtwork(raw, tracks),
    trackCount: typeof raw?.track_count === 'number' ? raw.track_count : (tracks?.length ?? raw?.tracks?.length ?? 0),
    permalinkUrl: raw?.permalink_url ?? null,
    isAlbum: raw?.is_album === true,
    description: raw?.description?.trim() || raw?.short_description?.trim() || null,
    sharing,
    likesCount: typeof raw?.likes_count === 'number' ? raw.likes_count : null,
    repostsCount: typeof raw?.reposts_count === 'number' ? raw.reposts_count : null,
    releaseDate: raw?.release_date?.trim() || raw?.display_date?.trim() || raw?.created_at?.trim() || null,
    displayDate: raw?.display_date?.trim() || null,
    createdAt: raw?.created_at?.trim() || null,
    setType: raw?.set_type?.trim().toLowerCase() || null,
    ...(tracks !== undefined && { tracks }),
  };
}

async function readStoredFlag(key: string, fallback: boolean): Promise<boolean> {
  const data = await browser.storage.local.get(key);
  return typeof data[key] === 'boolean' ? data[key] : fallback;
}

const SOUNDCLOUD_COOKIE_URLS = [
  `${WEB_BASE}/`,
  'https://www.soundcloud.com/',
  'https://secure.soundcloud.com/',
];

function normalizeOAuthToken(raw: string | null | undefined): string | null {
  let token = raw?.trim() ?? '';
  if (!token) return null;
  if (/%[0-9A-Fa-f]{2}/.test(token)) {
    try {
      token = decodeURIComponent(token).trim();
    } catch {
      // Keep original value if malformed percent-encoding.
    }
  }
  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
    token = token.slice(1, -1).trim();
  }
  token = token.replace(/^OAuth\s+/i, '').trim();
  if (!token || token === 'null' || token === 'undefined' || token === 'false') return null;
  return token;
}

async function oauthCookie(): Promise<string | null> {
  const cookiesApi = browser.cookies as typeof browser.cookies & {
    getAll?: (filter: { name?: string }) => Promise<Browser.cookies.Cookie[]>;
  };
  if (typeof cookiesApi.getAll === 'function') {
    const all = await cookiesApi.getAll({ name: 'oauth_token' }).catch(() => []);
    for (const c of all) {
      if (!/(^|\.)soundcloud\.com$/i.test(c.domain ?? '')) continue;
      const token = normalizeOAuthToken(c.value);
      if (token) return token;
    }
  }
  for (const url of SOUNDCLOUD_COOKIE_URLS) {
    const cookie = await browser.cookies.get({ url, name: 'oauth_token' }).catch(() => null);
    const token = normalizeOAuthToken(cookie?.value);
    if (token) return token;
  }
  return null;
}

async function effectiveToken(allowRefresh = true): Promise<string | null> {
  const cookieToken = await oauthCookie();
  if (!cookieToken) {
    // Browser cookie is authoritative: when signed out of SoundCloud in the browser,
    // immediately clear any stored token/profile instead of continuing as the old account.
    await forgetCookieSession();
    return null;
  }
  const saved = await readSavedToken();
  if (saved !== cookieToken) {
    await saveToken(cookieToken);
    if (saved) {
      invalidateSession();
      await saveUser(null);
    }
  }
  const token = cookieToken;

  if (allowRefresh && token && sessionRefresher && isTokenExpiredOrExpiring(token)) {
    const refreshed = await tryRefreshSession(token);
    if (refreshed) return refreshed;
  }
  return token;
}

/** Proactively refreshes the saved SoundCloud JWT when it is close to expiring. */
export async function refreshTokenIfExpiringSoon(bufferMs = TOKEN_BACKGROUND_BUFFER_MS): Promise<boolean> {
  const connected = await readStoredFlag(STORAGE_CONNECTED, true);
  if (!connected || !sessionRefresher) return false;
  const current = await effectiveToken(false);
  if (!current || !isTokenExpiredOrExpiring(current, bufferMs)) return false;
  const refreshed = await tryRefreshSession(current);
  return Boolean(refreshed);
}

export async function clearStaleSessionCookie(): Promise<void> {
  invalidateSession();
  await saveToken(null);
  await saveUser(null);
  const remove = (browser.cookies as { remove?: (details: { url: string; name: string }) => Promise<unknown> }).remove;
  if (typeof remove !== 'function') return;
  for (const url of SOUNDCLOUD_COOKIE_URLS) {
    await remove({ url, name: 'oauth_token' }).catch(() => {});
  }
}

/** Extracts SoundCloud's public web `client_id` from its live JS bundles. */
async function extractClientId(): Promise<string> {
  const pageRes = await fetch(WEB_BASE, {
    credentials: 'omit',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!pageRes.ok) throw new Error(`SoundCloud homepage returned HTTP ${pageRes.status}`);
  const html = await pageRes.text();
  const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)]
    .map((m) => m[1]!)
    .reverse();

  for (const url of scripts) {
    try {
      const jsRes = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!jsRes.ok) continue;
      const js = await jsRes.text();
      const match = /client_id\s*:\s*"([a-zA-Z0-9]{32})"/.exec(js);
      if (match?.[1]) return match[1];
    } catch {
      // Try next bundle.
    }
  }
  throw new Error('Could not locate SoundCloud client_id');
}

async function getClientId(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedClientId && now - cachedClientId.fetchedAt < CLIENT_ID_TTL_MS) {
    return cachedClientId.value;
  }
  if (!forceRefresh) {
    const stored = (await browser.storage.local.get(STORAGE_CLIENT_ID))[STORAGE_CLIENT_ID] as CachedClientId | undefined;
    if (stored?.value && now - stored.fetchedAt < CLIENT_ID_TTL_MS) {
      cachedClientId = stored;
      return stored.value;
    }
  }
  if (forceRefresh) {
    cachedClientId = null;
    clientIdPromise = null;
  }
  clientIdPromise ??= extractClientId()
    .then(async (value) => {
      const entry = { value, fetchedAt: Date.now() };
      cachedClientId = entry;
      await browser.storage.local.set({ [STORAGE_CLIENT_ID]: entry }).catch(() => {});
      return value;
    })
    .finally(() => {
      clientIdPromise = null;
    });
  return clientIdPromise;
}

type QueryParams =
  | Record<string, string | number | undefined>
  | ((clientId: string) => Record<string, string | number | undefined>);

function isDataDomeBlock(status: number, rawBody: string): boolean {
  if (status !== 403) return false;
  const lower = rawBody.toLowerCase();
  return lower.includes('captcha-delivery') || lower.includes('datadome') || lower.includes('x-dd-');
}

export function extractDataDomeChallengeUrl(status: number, rawBody: string): string | null {
  if (!isDataDomeBlock(status, rawBody)) return null;
  try {
    const parsed = JSON.parse(rawBody) as { url?: unknown };
    const candidate = typeof parsed.url === 'string' ? parsed.url.trim() : '';
    if (!candidate) return null;
    const u = new URL(candidate);
    if (u.protocol !== 'https:') return null;
    if (!/(^|\.)(captcha-delivery\.com|datadome\.co)$/i.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function parseApiErrorMessage(status: number, rawBody: string): string {
  const body = rawBody.trim();
  if (body) {
    try {
      const parsed = JSON.parse(body) as {
        error_message?: string;
        message?: string;
        error?: string;
        errors?: Array<{ error_message?: string }>;
      };
      const msg =
        parsed.error_message?.trim() ||
        parsed.message?.trim() ||
        parsed.error?.trim() ||
        parsed.errors?.[0]?.error_message?.trim();
      if (msg) return `SoundCloud API HTTP ${status}: ${msg}`;
    } catch {
      // Fall through to text checks.
    }
    const lower = body.toLowerCase();
    if (status === 403 && (lower.includes('captcha-delivery') || lower.includes('datadome') || lower.includes('x-dd-'))) {
      return 'SoundCloud blocked this action (HTTP 403)';
    }
    if (status === 403 && (lower.includes('cloudfront') || lower.includes('request could not be satisfied'))) {
      return 'SoundCloud gateway blocked this request (HTTP 403)';
    }
    if (!lower.startsWith('<!doctype') && !lower.startsWith('<html') && body.length <= 200) {
      return `SoundCloud API HTTP ${status}: ${body}`;
    }
  }
  return `SoundCloud API HTTP ${status}`;
}

async function apiRequest<T>(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  pathOrUrl: string,
  params: QueryParams = {},
  withAuth = false,
  body?: unknown,
  formParams?: Record<string, string>,
  preferWebSession = true,
): Promise<T> {
  await installSoundCloudFetchRule();
  let token: string | null = null;
  if (withAuth) {
    const connected = await readStoredFlag(STORAGE_CONNECTED, true);
    if (connected) token = await effectiveToken();
  }

  let lastAuthStatus: number | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let clientId: string;
    try {
      clientId = await getClientId(attempt > 0);
    } catch (error) {
      if (lastAuthStatus === 401 && token) {
        throw new SoundCloudAuthError('SoundCloud session expired');
      }
      throw error;
    }
    const trimmedTarget = pathOrUrl.trim();
    const looksAbsolute = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmedTarget) || trimmedTarget.startsWith('//');
    const url = looksAbsolute
      ? parseAllowedApiUrl(trimmedTarget)
      : trimmedTarget.startsWith('/')
        ? parseAllowedApiUrl(`${API_BASE}${trimmedTarget}`)
        : null;
    if (!url) {
      throw new Error('SoundCloud API request blocked: disallowed host or protocol');
    }
    url.searchParams.set('client_id', clientId);
    const resolvedParams = typeof params === 'function' ? params(clientId) : params;
    for (const [k, v] of Object.entries(resolvedParams)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }

    const finalUrl = parseAllowedApiUrl(url.toString());
    if (!finalUrl) {
      throw new Error('SoundCloud API request blocked: disallowed host or protocol');
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `OAuth ${token}`;
    let requestBody: string | undefined;
    if (formParams !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      requestBody = new URLSearchParams(formParams).toString();
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      requestBody = JSON.stringify(body);
    }

    const isIdempotent = method === 'GET' || method === 'PUT' || method === 'DELETE';
    let status: number;
    let text: string;
    const shouldUseExecutor = Boolean(preferWebSession && method !== 'GET' && withAuth && token && webRequestExecutor);
    const bridgeResult = shouldUseExecutor
      ? await webRequestExecutor!({ method, url: finalUrl.toString(), headers, body: requestBody }).catch(() => null)
      : null;

    if (shouldUseExecutor && bridgeResult?.abortedBeforeSend) {
      // Queue/page-ready deadline expired before fetch() ran: guaranteed NOT sent,
      // so do not fall back to direct fetch and do not mark outcome as unknown.
      throw new Error('SoundCloud request timed out before sending — please try again');
    }

    if (shouldUseExecutor && bridgeResult === null) {
      // The executor may have transmitted the request before failing/timing out.
      // Never silently repeat it via direct fetch().
      throw new SoundCloudOutcomeUnknownError(
        'SoundCloud request timed out with an unknown outcome — please verify before retrying',
      );
    }

    if (bridgeResult && !bridgeResult.notSent) {
      status = bridgeResult.status;
      text = bridgeResult.body;
    } else {
      const res = await fetch(finalUrl.toString(), {
        method,
        credentials: method !== 'GET' && withAuth && token ? 'include' : 'omit',
        headers,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = res.status;
      text = status === 204 ? '' : await res.text().catch(() => '');
    }

    if ((status === 401 || status === 403) && attempt === 0) {
      if (status === 403 && isDataDomeBlock(status, text)) {
        const challengeUrl = extractDataDomeChallengeUrl(status, text);
        const msg = challengeUrl
          ? 'SoundCloud verification required — complete the check in the verification window'
          : parseApiErrorMessage(status, text);
        if (challengeUrl) throw new SoundCloudChallengeError(msg, challengeUrl);
        throw new Error(msg);
      }
      if (!isIdempotent) {
        // Do not auto-retry non-idempotent POST requests after they were sent.
        if (status === 401 && token) {
          throw new SoundCloudAuthError('SoundCloud session expired — please verify before retrying');
        }
        throw new Error(parseApiErrorMessage(status, text));
      }
      if (status === 401 && withAuth && token && sessionRefresher) {
        const refreshed = await tryRefreshSession(token);
        if (refreshed) {
          token = refreshed;
          lastAuthStatus = null;
          continue;
        }
      }
      lastAuthStatus = status;
      continue;
    }
    if (status < 200 || status >= 300) {
      if (status === 401 && token) {
        throw new SoundCloudAuthError('SoundCloud session expired');
      }
      const challengeUrl = extractDataDomeChallengeUrl(status, text);
      const msg = challengeUrl
        ? 'SoundCloud verification required — complete the check in the verification window'
        : parseApiErrorMessage(status, text);
      if (challengeUrl) throw new SoundCloudChallengeError(msg, challengeUrl);
      throw new Error(msg);
    }
    if (status === 204 || !text.trim()) return undefined as T;
    return JSON.parse(text) as T;
  }
  throw new Error('SoundCloud API rejected the request');
}

async function apiGet<T>(pathOrUrl: string, params: Record<string, string | number | undefined> = {}, withAuth = false): Promise<T> {
  return apiRequest<T>('GET', pathOrUrl, params, withAuth);
}

/** Tries authenticated GET first for private/personalized access, falling back to anonymous `client_id` on 401. */
async function apiGetPublic<T>(pathOrUrl: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  try {
    return await apiGet<T>(pathOrUrl, params, true);
  } catch (error) {
    if (error instanceof SoundCloudAuthError) {
      return apiGet<T>(pathOrUrl, params, false);
    }
    throw error;
  }
}

async function hydrateTracks(rawTracks: RawTrack[]): Promise<SoundCloudTrack[]> {
  const missingIds = [
    ...new Set(
      rawTracks
        .filter((t) => t.id != null && (!t.title || !t.user?.username))
        .map((t) => String(t.id)),
    ),
  ];

  const hydratedMap = new Map<string, RawTrack>();
  for (let i = 0; i < missingIds.length; i += 50) {
    const batch = missingIds.slice(i, i + 50);
    const list = await apiGetPublic<RawTrack[]>('/tracks', { ids: batch.join(',') }).catch(() => []);
    for (const item of list) {
      if (item.id != null) hydratedMap.set(String(item.id), item);
    }
  }

  return rawTracks
    .map((t) => {
      const id = String(t.id ?? '');
      const full = hydratedMap.get(id);
      return mapTrack(full ?? (t.title ? t : undefined));
    })
    .filter((t): t is SoundCloudTrack => t !== null);
}

export async function authState(): Promise<SoundCloudAuthState> {
  const connected = await readStoredFlag(STORAGE_CONNECTED, true);
  if (!connected) {
    const browserToken = await oauthCookie();
    return { browserSignedIn: Boolean(browserToken), connected: false, signedIn: false, user: null, problem: null };
  }
  const token = await effectiveToken();
  if (!token) {
    cachedUser = undefined;
    return { browserSignedIn: false, connected: false, signedIn: false, user: null, problem: null };
  }
  if (cachedUser && !isTokenExpiredOrExpiring(token, 0)) {
    return { browserSignedIn: true, connected: true, signedIn: true, user: cachedUser, problem: null };
  }
  try {
    const me = await apiGet<RawUser>('/me', {}, true);
    const mapped = mapUser(me);
    if (!mapped.id) throw new SoundCloudAuthError('SoundCloud session expired');
    cachedUser = { id: mapped.id, name: mapped.name, handle: mapped.handle, avatarUrl: mapped.avatarUrl };
    await saveUser(cachedUser);
    return { browserSignedIn: true, connected: true, signedIn: true, user: cachedUser, problem: null };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    const fallbackUser = await readSavedUser();
    if (fallbackUser) {
      // Do not populate `cachedUser` on failure so `problem` stays visible to the UI
      // until `/me` actually succeeds again.
      return { browserSignedIn: true, connected: true, signedIn: true, user: fallbackUser, problem };
    }
    return { browserSignedIn: true, connected: true, signedIn: false, user: null, problem };
  }
}

export async function prepareSignIn(): Promise<void> {
  // Keep any existing session intact until the user explicitly disconnects or
  // completes a new sign-in that replaces the oauth_token cookie.
}

export async function setConnected(connected: boolean): Promise<SoundCloudAuthState> {
  await browser.storage.local.set({ [STORAGE_CONNECTED]: connected });
  invalidateSession();
  if (!connected) {
    await saveToken(null);
    await saveUser(null);
  }
  return authState();
}

export async function search(
  query: string,
  kind: SoundCloudSearchKind = 'all',
  limit = 20,
  offset = 0,
): Promise<SoundCloudSearchResults> {
  const q = query.trim();
  if (!q) return { tracks: [], albums: [], playlists: [], users: [] };

  const fetchTracks = () =>
    apiGetPublic<{ collection?: RawTrack[] }>('/search/tracks', { q, limit, offset }).then((r) =>
      (r.collection ?? []).map(mapTrack).filter((t): t is SoundCloudTrack => t !== null),
    );
  const fetchAlbums = () =>
    apiGetPublic<{ collection?: RawPlaylist[] }>('/search/albums', { q, limit: Math.min(limit, 15), offset }).then((r) =>
      (r.collection ?? [])
        .map((p) => mapPlaylist(p, false))
        .filter((p): p is SoundCloudPlaylist => p !== null)
        .map((p) => ({ ...p, isAlbum: true })),
    );
  const fetchPlaylists = () =>
    apiGetPublic<{ collection?: RawPlaylist[] }>(
      '/search/playlists_without_albums',
      { q, limit: Math.min(limit, 15), offset },
    )
      .catch((error) => {
        if (error instanceof SoundCloudChallengeError) throw error;
        return apiGetPublic<{ collection?: RawPlaylist[] }>('/search/playlists', { q, limit: Math.min(limit, 15), offset });
      })
      .then((r) =>
        (r.collection ?? []).map((p) => mapPlaylist(p, false)).filter((p): p is SoundCloudPlaylist => p !== null),
      );
  const fetchUsers = () =>
    apiGetPublic<{ collection?: RawUser[] }>('/search/users', { q, limit: Math.min(limit, 15), offset }).then((r) =>
      (r.collection ?? []).map(mapUser).filter((u) => Boolean(u.id)),
    );

  if (kind === 'tracks') return { tracks: await fetchTracks(), albums: [], playlists: [], users: [] };
  if (kind === 'albums') return { tracks: [], albums: await fetchAlbums(), playlists: [], users: [] };
  if (kind === 'playlists') return { tracks: [], albums: [], playlists: await fetchPlaylists(), users: [] };
  if (kind === 'users') return { tracks: [], albums: [], playlists: [], users: await fetchUsers() };

  const settled = await Promise.allSettled([fetchTracks(), fetchAlbums(), fetchPlaylists(), fetchUsers()]);
  const challenge = settled.find(
    (r): r is PromiseRejectedResult => r.status === 'rejected' && r.reason instanceof SoundCloudChallengeError,
  );
  if (challenge) throw challenge.reason;
  const allFailed = settled.every((r) => r.status === 'rejected');
  if (allFailed) {
    throw (settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason ??
      new Error('SoundCloud search failed'));
  }
  return {
    tracks: settled[0].status === 'fulfilled' ? settled[0].value : [],
    albums: settled[1].status === 'fulfilled' ? settled[1].value : [],
    playlists: settled[2].status === 'fulfilled' ? settled[2].value : [],
    users: settled[3].status === 'fulfilled' ? settled[3].value : [],
  };
}

export async function suggestions(query: string, limit = 8): Promise<string[]> {
  const q = query.trim();
  if (!q) return [];
  const res = await apiGet<{ collection?: Array<{ output?: string; query?: string }> }>(
    '/search/queries',
    { q, limit },
    false,
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of res.collection ?? []) {
    const val = (item.output ?? item.query ?? '').trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function rankTranscoding(t: RawTranscoding, preferredFormat: SoundCloudStreamFormat = 'auto'): number {
  const protocol = t.format?.protocol ?? '';
  const mime = t.format?.mime_type ?? '';
  const preset = t.preset ?? '';
  let score = t.snipped ? -1000 : 0;
  const isAac160 = preset === 'aac_160k' || (protocol === 'hls' && mime.includes('mp4') && preset.includes('160'));
  const isMp3Progressive = protocol === 'progressive' && mime.includes('mpeg');
  const isMp4 = protocol === 'hls' && mime.includes('mp4');
  const isOpus = (protocol === 'hls' && mime.includes('ogg')) || preset.startsWith('opus');
  const isMp3Hls = protocol === 'hls' && mime.includes('mpeg') && !mime.includes('mpegurl');

  if (preferredFormat === 'mp3') {
    if (isMp3Progressive) score += 70;
    else if (isMp3Hls) score += 55;
    else if (isAac160) score += 45;
    else if (isMp4) score += 35;
    else if (isOpus) score += 25;
    else if (mime === 'audio/mpegurl' || preset === 'abr_sq') score += 5;
  } else if (preferredFormat === 'opus') {
    if (isOpus) score += 70;
    else if (isAac160) score += 50;
    else if (isMp3Progressive) score += 45;
    else if (isMp4) score += 35;
    else if (isMp3Hls) score += 20;
    else if (mime === 'audio/mpegurl' || preset === 'abr_sq') score += 5;
  } else {
    if (isAac160) score += 50;
    else if (isMp3Progressive) score += 45;
    else if (isMp4) score += 35;
    else if (isOpus) score += 25;
    else if (isMp3Hls) score += 20;
    else if (mime === 'audio/mpegurl' || preset === 'abr_sq') score += 5;
  }
  return score;
}

function metaForTranscoding(t: RawTranscoding): { transport: 'hls' | null; codec: 'aac' | 'mp3' | 'opus' | null; kbps: number | null } {
  const protocol = t.format?.protocol ?? '';
  const mime = t.format?.mime_type ?? '';
  const preset = t.preset ?? '';
  const transport = protocol === 'hls' ? 'hls' : null;
  const codec = mime.includes('mp4') || preset.startsWith('aac')
    ? 'aac'
    : mime.includes('opus') || preset.startsWith('opus')
      ? 'opus'
      : (mime.includes('mpeg') && !mime.includes('mpegurl')) || preset.startsWith('mp3')
        ? 'mp3'
        : null;
  const kbpsMatch = /(\d+)k/i.exec(preset);
  const kbps = kbpsMatch ? Number(kbpsMatch[1]) : codec === 'mp3' ? 128 : codec === 'opus' ? 64 : null;
  return { transport, codec, kbps };
}

export async function stream(trackId: string, format: SoundCloudStreamFormat = 'auto'): Promise<SoundCloudStream | null> {
  const raw = await apiGetPublic<RawTrack>(`/tracks/${encodeURIComponent(trackId)}`);
  const transcodings = (raw.media?.transcodings ?? [])
    .filter((t) => Boolean(t.url) && (t.format?.protocol === 'hls' || t.format?.protocol === 'progressive'))
    .sort((a, b) => rankTranscoding(b, format) - rankTranscoding(a, format));

  for (const t of transcodings) {
    if (!isAllowedTranscodingUrl(t.url)) continue;
    try {
      const answered = await apiGetPublic<{ url?: string }>(
        t.url!,
        raw.track_authorization ? { track_authorization: raw.track_authorization } : {},
      );
      if (!answered.url) continue;
      const meta = metaForTranscoding(t);
      return {
        url: answered.url,
        transport: meta.transport,
        codec: meta.codec,
        kbps: meta.kbps,
        snipped: Boolean(t.snipped),
      };
    } catch {
      // Try next transcoding.
    }
  }
  return null;
}

interface PagedResponse<T> {
  collection?: T[];
  next_href?: string | null;
}

async function fetchPaged<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  withAuth: boolean,
  maxPages = 30,
): Promise<T[]> {
  const out: T[] = [];
  const seenHrefs = new Set<string>();
  let nextUrl: string | null = path;
  for (let page = 0; page < maxPages && nextUrl; page++) {
    const res: PagedResponse<T> = await apiGet<PagedResponse<T>>(
      nextUrl,
      page === 0 ? { limit: 200, linked_partitioning: 1, ...params } : {},
      withAuth,
    );
    const items = res.collection ?? [];
    out.push(...items);
    const candidate = normalizeApiCursor(res.next_href);
    if (!candidate || seenHrefs.has(candidate) || items.length === 0) break;
    seenHrefs.add(candidate);
    nextUrl = candidate;
  }
  return out;
}

export async function playlist(
  playlistId: string,
  limit?: number,
  cursor?: string | null,
): Promise<SoundCloudPlaylist> {
  if (playlistId === 'likes') {
    const auth = await authState();
    if (!auth.signedIn || !auth.user) throw new SoundCloudAuthError('Sign in to SoundCloud to view Liked Tracks');
    if (cursor !== undefined || limit !== undefined) {
      const effectiveLimit = limit ?? 50;
      const safeCursor = normalizeApiCursor(cursor);
      const path = safeCursor ?? `/users/${encodeURIComponent(auth.user.id)}/track_likes`;
      const params = safeCursor ? {} : { limit: effectiveLimit, linked_partitioning: 1 };
      const res = await apiGet<{ collection?: Array<{ track?: RawTrack }>; next_href?: string | null }>(
        path,
        params,
        true,
      );
      const seen = new Set<string>();
      const tracks = (res.collection ?? [])
        .map((entry) => mapTrack(entry.track))
        .filter((t): t is SoundCloudTrack => {
          if (!t || seen.has(t.id)) return false;
          seen.add(t.id);
          return true;
        });
      let nextHref = nextApiCursor(res.collection, res.next_href, safeCursor);
      let totalLikes = tracks.length;
      if (!safeCursor && nextHref) {
        const me = await apiGet<{ likes_count?: number }>(`/users/${encodeURIComponent(auth.user.id)}`, {}, true).catch(
          () => null,
        );
        if (typeof me?.likes_count === 'number' && Number.isFinite(me.likes_count)) {
          totalLikes = Math.max(tracks.length, me.likes_count);
          if (tracks.length >= me.likes_count) {
            nextHref = null;
          }
        }
      }
      return {
        id: 'likes',
        title: 'Liked Tracks',
        owner: auth.user.name,
        ownerId: auth.user.id,
        artworkUrl: auth.user.avatarUrl ?? tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
        trackCount: totalLikes,
        permalinkUrl: 'https://soundcloud.com/you/likes',
        isAlbum: false,
        tracks,
        nextHref,
      };
    }
    const items = await fetchPaged<{ track?: RawTrack }>(
      `/users/${encodeURIComponent(auth.user.id)}/track_likes`,
      { limit: 200 },
      true,
      15,
    );
    const seen = new Set<string>();
    const tracks = items
      .map((entry) => mapTrack(entry.track))
      .filter((t): t is SoundCloudTrack => {
        if (!t || seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      });
    return {
      id: 'likes',
      title: 'Liked Tracks',
      owner: auth.user.name,
      ownerId: auth.user.id,
      artworkUrl: auth.user.avatarUrl ?? tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
      trackCount: tracks.length,
      permalinkUrl: 'https://soundcloud.com/you/likes',
      isAlbum: false,
      tracks,
      nextHref: null,
    };
  }
  const path = isSystemPlaylistId(playlistId)
    ? `/system-playlists/${encodeURIComponent(playlistId)}`
    : `/playlists/${encodeURIComponent(playlistId)}`;
  const raw = await apiGetPublic<RawPlaylist>(path);
  const tracks = await hydrateTracks(raw.tracks ?? []);
  const mapped = mapPlaylist({ ...raw, tracks: [] }, false);
  if (!mapped) throw new Error('Playlist not found');
  return {
    ...mapped,
    artworkUrl: playlistArtwork(raw, tracks),
    trackCount: mapped.trackCount || tracks.length,
    tracks,
  };
}

interface RawActivityEntry {
  type?: string;
  kind?: string;
  created_at?: string | null;
  user?: RawUser | null;
  track?: RawTrack | null;
  playlist?: RawPlaylist | null;
}

type StreamActivityActor = {
  id: string | null;
  name: string;
};

type StreamActivityMeta = {
  kind: 'upload' | 'repost';
  by: string | null;
  byId: string | null;
  byList?: string[];
  byActors?: StreamActivityActor[];
  at: string | null;
};

function activityTimeMs(at: string | null | undefined): number {
  if (!at) return 0;
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : 0;
}

function appendUniqueActor(
  actors: StreamActivityActor[],
  names: string[],
  candidate: StreamActivityActor,
  preferCandidateName = false,
): void {
  const name = candidate.name.trim();
  if (!name) return;
  const id = candidate.id?.trim() || null;
  const existingIdx = actors.findIndex((existing) =>
    id && existing.id ? existing.id === id : existing.name.toLowerCase() === name.toLowerCase(),
  );
  if (existingIdx < 0) {
    actors.push({ id, name });
    if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      names.push(name);
    }
    return;
  }
  const existing = actors[existingIdx]!;
  if (preferCandidateName && existing.name !== name) {
    const oldName = existing.name;
    actors[existingIdx] = { id: existing.id ?? id, name };
    const nameIdx = names.findIndex((n) => n.toLowerCase() === oldName.toLowerCase());
    if (nameIdx >= 0) names[nameIdx] = name;
  } else if (!existing.id && id) {
    actors[existingIdx] = { ...existing, id };
  }
}

function actorsFromMeta(meta: StreamActivityMeta): StreamActivityActor[] {
  if (meta.byActors && meta.byActors.length > 0) return meta.byActors.map((a) => ({ id: a.id || null, name: a.name }));
  if (meta.kind === 'repost' && meta.byList && meta.byList.length > 0) {
    return meta.byList.map((name, idx) => ({ id: idx === 0 ? meta.byId || null : null, name }));
  }
  if (meta.kind === 'repost' && meta.by) return [{ id: meta.byId || null, name: meta.by }];
  return [];
}

function mergeActivityMeta(prev: StreamActivityMeta | undefined, next: StreamActivityMeta): StreamActivityMeta {
  if (!prev) {
    if (next.kind === 'repost' && next.by) {
      const actors = [{ id: next.byId || null, name: next.by }];
      return { ...next, byList: [next.by], byActors: actors };
    }
    return next;
  }
  const prevMs = activityTimeMs(prev.at);
  const nextMs = activityTimeMs(next.at);
  // Direct upload metadata always beats repost metadata (preserving reposters in
  // byList/byActors) so tracks from followed artists stay under Uploads even when
  // someone else reposts them later. Among same-kind entries, the newer timestamp wins.
  const winner =
    next.kind === 'upload' && prev.kind === 'repost'
      ? next
      : prev.kind === 'upload' && next.kind === 'repost'
        ? prev
        : nextMs > prevMs
          ? next
          : prev;
  const loser = winner === next ? prev : next;

  const mergedActors: StreamActivityActor[] = [];
  const mergedReposters: string[] = [];
  if (winner.kind === 'repost' && winner.by) {
    appendUniqueActor(mergedActors, mergedReposters, { id: winner.byId || null, name: winner.by }, true);
  }
  for (const a of actorsFromMeta(winner)) appendUniqueActor(mergedActors, mergedReposters, a, true);
  for (const a of actorsFromMeta(loser)) appendUniqueActor(mergedActors, mergedReposters, a, false);
  const extra =
    mergedReposters.length > 0
      ? { byList: mergedReposters, byActors: mergedActors }
      : {};
  return {
    ...winner,
    ...extra,
  };
}

function mergeFreshTrack(prev: SoundCloudTrack, next: SoundCloudTrack): SoundCloudTrack {
  const prevMod = activityTimeMs(prev.lastModified);
  const nextMod = activityTimeMs(next.lastModified);
  const newer = nextMod > prevMod ? next : prev;
  const older = newer === next ? prev : next;
  return {
    ...older,
    ...newer,
    artworkUrl: newer.artworkUrl ?? older.artworkUrl,
    artistAvatarUrl: newer.artistAvatarUrl ?? older.artistAvatarUrl,
    durationSec: newer.durationSec ?? older.durationSec,
    playbackCount: newer.playbackCount ?? older.playbackCount,
    likesCount: newer.likesCount ?? older.likesCount,
    repostsCount: newer.repostsCount ?? older.repostsCount,
    commentCount: newer.commentCount ?? older.commentCount,
    publisherMetadata: newer.publisherMetadata ?? older.publisherMetadata,
    waveformUrl: newer.waveformUrl ?? older.waveformUrl,
    releaseDate: newer.releaseDate ?? older.releaseDate,
    displayDate: newer.displayDate ?? older.displayDate,
    createdAt: newer.createdAt ?? older.createdAt,
    lastModified: newer.lastModified ?? older.lastModified,
    artistVerified: newer.artistVerified ?? older.artistVerified,
  };
}

function mergeFreshPlaylist(prev: SoundCloudPlaylist, next: SoundCloudPlaylist): SoundCloudPlaylist {
  return {
    ...prev,
    ...next,
    artworkUrl: next.artworkUrl ?? prev.artworkUrl,
    trackCount: next.trackCount || prev.trackCount,
    likesCount: next.likesCount ?? prev.likesCount,
    repostsCount: next.repostsCount ?? prev.repostsCount,
    releaseDate: next.releaseDate ?? prev.releaseDate,
    displayDate: next.displayDate ?? prev.displayDate,
    createdAt: next.createdAt ?? prev.createdAt,
    setType: next.setType ?? prev.setType,
    description: next.description ?? prev.description,
  };
}

function isSelfRepostEntry(entry: RawActivityEntry, excludeUserId?: string | null): boolean {
  const myId = excludeUserId?.trim();
  if (!myId) return false;
  if (!/repost/i.test(entry.type ?? '')) return false;
  const actorId = entry.user?.id != null ? String(entry.user.id).trim() : '';
  return Boolean(actorId && actorId === myId);
}

/**
 * Promotes a repost activity to `upload` when the item's uploader is in the user's
 * complete followed-user set. Preserves non-self reposters in `byList`/`byActors`
 * so classification is deterministic from depth 0 and never flips on pagination.
 */
export function promoteFollowedActivityMeta(
  meta: StreamActivityMeta,
  uploaderId: string | null | undefined,
  followedUserIds: ReadonlySet<string> | null | undefined,
): StreamActivityMeta {
  if (meta.kind === 'upload' || !followedUserIds || !uploaderId) return meta;
  if (!followedUserIds.has(uploaderId)) return meta;
  const actors = actorsFromMeta(meta);
  const names = actors.map((a) => a.name);
  return {
    ...meta,
    kind: 'upload',
    ...(actors.length > 0 ? { byActors: actors, byList: names } : {}),
  };
}

function collectActivity(
  entries: RawActivityEntry[] | undefined,
  excludeUserId?: string | null,
  followedUserIds?: ReadonlySet<string> | null,
): {
  tracks: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  trackActivity: Record<string, StreamActivityMeta>;
  playlistActivity: Record<string, StreamActivityMeta>;
  droppedSelfReposts: number;
} {
  const trackIdx = new Map<string, number>();
  const playlistIdx = new Map<string, number>();
  const tracks: SoundCloudTrack[] = [];
  const playlists: SoundCloudPlaylist[] = [];
  const trackActivity: Record<string, StreamActivityMeta> = {};
  const playlistActivity: Record<string, StreamActivityMeta> = {};
  let droppedSelfReposts = 0;
  for (const entry of entries ?? []) {
    if (isSelfRepostEntry(entry, excludeUserId)) {
      droppedSelfReposts += 1;
      continue;
    }
    const isRepost = /repost/i.test(entry.type ?? '');
    const actor = entry.user ? mapUser(entry.user) : null;
    const rawMeta: StreamActivityMeta = {
      kind: isRepost ? 'repost' : 'upload',
      by: actor?.name?.trim() || null,
      byId: actor?.id || null,
      at: entry.created_at?.trim() || null,
    };
    const rawTrack = entry.track ?? (entry.kind === 'track' ? (entry as RawTrack) : null);
    const track = mapTrack(rawTrack);
    if (track) {
      const existing = trackIdx.get(track.id);
      if (existing === undefined) {
        trackIdx.set(track.id, tracks.length);
        tracks.push(track);
      } else {
        tracks[existing] = mergeFreshTrack(tracks[existing]!, track);
      }
      const trackMeta = promoteFollowedActivityMeta(rawMeta, track.artistId, followedUserIds);
      trackActivity[track.id] = mergeActivityMeta(trackActivity[track.id], trackMeta);
    }
    const rawPl =
      entry.playlist ??
      (entry.kind === 'playlist' || entry.kind === 'system-playlist' ? (entry as RawPlaylist) : null);
    const pl = mapPlaylist(rawPl, false);
    if (pl) {
      const existing = playlistIdx.get(pl.id);
      if (existing === undefined) {
        playlistIdx.set(pl.id, playlists.length);
        playlists.push(pl);
      } else {
        playlists[existing] = mergeFreshPlaylist(playlists[existing]!, pl);
      }
      const plMeta = promoteFollowedActivityMeta(rawMeta, pl.ownerId, followedUserIds);
      playlistActivity[pl.id] = mergeActivityMeta(playlistActivity[pl.id], plMeta);
    }
  }
  return { tracks, playlists, trackActivity, playlistActivity, droppedSelfReposts };
}

export async function userSummary(userId: string): Promise<{
  user: SoundCloudUser;
  topTracks: SoundCloudTrack[];
}> {
  const encodedId = encodeURIComponent(userId);
  const [rawUser, rawTopTracks] = await Promise.all([
    apiGetPublic<RawUser>(`/users/${encodedId}`),
    apiGetPublic<{ collection?: RawTrack[] }>(`/users/${encodedId}/toptracks`, { limit: 25 })
      .then((r) => r.collection ?? [])
      .catch(() => [] as RawTrack[]),
  ]);
  const seenTop = new Set<string>();
  const topTracks = rawTopTracks
    .map(mapTrack)
    .filter((t): t is SoundCloudTrack => {
      if (!t || seenTop.has(t.id)) return false;
      seenTop.add(t.id);
      return true;
    });
  return { user: mapUser(rawUser), topTracks };
}

export async function user(userId: string): Promise<{
  user: SoundCloudUser;
  tracks: SoundCloudTrack[];
  topTracks: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  likes: SoundCloudTrack[];
  likedPlaylists: SoundCloudPlaylist[];
  reposts: SoundCloudTrack[];
  repostedPlaylists: SoundCloudPlaylist[];
}> {
  const encodedId = encodeURIComponent(userId);
  const auth = await authState().catch(() => null);
  const preferAuth = Boolean(auth?.signedIn);
  const fetchPublicPaged = async <T,>(path: string, maxPages: number): Promise<T[]> => {
    if (!preferAuth) {
      return fetchPaged<T>(path, {}, false, maxPages);
    }
    try {
      return await fetchPaged<T>(path, {}, true, maxPages);
    } catch (error) {
      if (error instanceof SoundCloudAuthError) {
        return fetchPaged<T>(path, {}, false, maxPages);
      }
      throw error;
    }
  };
  const sectionErrors: unknown[] = [];
  const captureSection = async <T,>(promise: Promise<T>): Promise<T> => {
    try {
      return await promise;
    } catch (error) {
      if (error instanceof SoundCloudChallengeError) throw error;
      sectionErrors.push(error);
      return [] as unknown as T;
    }
  };
  const [rawUser, rawTopTracks, rawTracks, rawPlaylists, rawLikes, rawReposts] = await Promise.all([
    apiGetPublic<RawUser>(`/users/${encodedId}`),
    apiGetPublic<{ collection?: RawTrack[] }>(`/users/${encodedId}/toptracks`, { limit: 25 })
      .then((r) => r.collection ?? [])
      .catch((error) => {
        if (error instanceof SoundCloudChallengeError) throw error;
        return [] as RawTrack[];
      }),
    captureSection(fetchPublicPaged<RawTrack>(`/users/${encodedId}/tracks`, 3)),
    captureSection(fetchPublicPaged<RawPlaylist>(`/users/${encodedId}/playlists`, 2)),
    captureSection(fetchPublicPaged<RawActivityEntry>(`/users/${encodedId}/likes`, 1)),
    captureSection(fetchPublicPaged<RawActivityEntry>(`/stream/users/${encodedId}/reposts`, 1)),
  ]);
  if (sectionErrors.length === 4) {
    throw sectionErrors[0];
  }
  const seenTop = new Set<string>();
  const topTracks = rawTopTracks
    .map(mapTrack)
    .filter((t): t is SoundCloudTrack => {
      if (!t || seenTop.has(t.id)) return false;
      seenTop.add(t.id);
      return true;
    });
  const seenTracks = new Set<string>();
  const tracks = rawTracks
    .map(mapTrack)
    .filter((t): t is SoundCloudTrack => {
      if (!t || seenTracks.has(t.id)) return false;
      seenTracks.add(t.id);
      return true;
    });
  const seenPlaylists = new Set<string>();
  const playlists = rawPlaylists
    .map((p) => mapPlaylist(p, false))
    .filter((p): p is SoundCloudPlaylist => {
      if (!p || seenPlaylists.has(p.id)) return false;
      seenPlaylists.add(p.id);
      return true;
    });
  const liked = collectActivity(rawLikes);
  const reposted = collectActivity(rawReposts);
  return {
    user: mapUser(rawUser),
    tracks,
    topTracks,
    playlists,
    likes: liked.tracks,
    likedPlaylists: liked.playlists,
    reposts: reposted.tracks,
    repostedPlaylists: reposted.playlists,
  };
}

function isSoundCloudResolvableUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return /(^|\.)soundcloud\.com$/i.test(parsed.hostname) || /(^|\.)snd\.click$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

export async function resolve(targetUrl: string): Promise<SoundCloudResolved | null> {
  const trimmed = targetUrl.trim();
  if (!isSoundCloudResolvableUrl(trimmed)) return null;
  const raw = await apiGetPublic<RawTrack | RawPlaylist | RawUser>('/resolve', { url: trimmed });
  const kind = (raw as { kind?: string }).kind;
  if (kind === 'track') {
    const track = mapTrack(raw as RawTrack);
    return track ? { kind: 'track', track } : null;
  }
  if (kind === 'playlist' || kind === 'system-playlist') {
    const pl = raw as RawPlaylist;
    const tracks = await hydrateTracks(pl.tracks ?? []);
    const mapped = mapPlaylist(pl, false);
    return mapped
      ? {
          kind: 'playlist',
          playlist: {
            ...mapped,
            artworkUrl: playlistArtwork(pl, tracks),
            tracks,
            trackCount: mapped.trackCount || tracks.length,
          },
        }
      : null;
  }
  if (kind === 'user') {
    const mapped = mapUser(raw as RawUser);
    return mapped.id ? { kind: 'user', user: mapped } : null;
  }
  return null;
}

export async function playlists(): Promise<SoundCloudPlaylist[]> {
  const auth = await authState();
  if (!auth.signedIn || !auth.user) throw new SoundCloudAuthError('Not signed in to SoundCloud');
  const playlistErrors: unknown[] = [];
  const capturePlaylistSource = async <T,>(promise: Promise<T>): Promise<T> => {
    try {
      return await promise;
    } catch (error) {
      if (error instanceof SoundCloudChallengeError) throw error;
      playlistErrors.push(error);
      return [] as unknown as T;
    }
  };
  const [libraryItems, userPlaylists, meDetails] = await Promise.all([
    capturePlaylistSource(
      fetchPaged<{ playlist?: RawPlaylist; system_playlist?: RawPlaylist }>(
        '/me/library/all',
        { limit: 200 },
        true,
        5,
      ),
    ),
    capturePlaylistSource(
      fetchPaged<RawPlaylist>(
        `/users/${encodeURIComponent(auth.user.id)}/playlists`,
        { limit: 200 },
        true,
        5,
      ),
    ),
    apiGet<{ likes_count?: number }>(`/users/${encodeURIComponent(auth.user.id)}`, {}, true).catch(() => null),
  ]);
  if (playlistErrors.length === 2) {
    throw playlistErrors[0];
  }

  const seen = new Set<string>();
  const likesCount =
    typeof meDetails?.likes_count === 'number' && Number.isFinite(meDetails.likes_count)
      ? Math.max(0, meDetails.likes_count)
      : 0;
  const out: SoundCloudPlaylist[] = [
    {
      id: 'likes',
      title: 'Liked Tracks',
      owner: auth.user.name,
      ownerId: auth.user.id,
      artworkUrl: auth.user.avatarUrl,
      trackCount: likesCount,
      permalinkUrl: 'https://soundcloud.com/you/likes',
      isAlbum: false,
    },
  ];
  const firstTrackIdByPlaylist = new Map<string, string>();
  for (const item of [
    ...userPlaylists,
    ...libraryItems.map((x) => x.playlist ?? x.system_playlist),
  ]) {
    const mapped = mapPlaylist(item, false);
    if (!mapped || seen.has(mapped.id)) continue;
    seen.add(mapped.id);
    const hasOwnArtwork = Boolean(
      upgradeArtwork(item?.artwork_url) ||
        upgradeArtwork(item?.calculated_artwork_url) ||
        firstRawTrackArtwork(item?.tracks),
    );
    if (!hasOwnArtwork && item?.tracks?.length) {
      const firstId = item.tracks.find((t) => t.id != null)?.id;
      if (firstId != null) firstTrackIdByPlaylist.set(mapped.id, String(firstId));
    }
    out.push(mapped);
  }
  const coverTrackIds = [...new Set(firstTrackIdByPlaylist.values())];
  if (coverTrackIds.length > 0) {
    const coverByTrackId = new Map<string, string>();
    for (let i = 0; i < coverTrackIds.length; i += 50) {
      const batch = coverTrackIds.slice(i, i + 50);
      const list = await apiGet<RawTrack[]>('/tracks', { ids: batch.join(',') }, true).catch(() => [] as RawTrack[]);
      for (const rawTrack of list) {
        const art = upgradeArtwork(rawTrack.artwork_url) ?? upgradeArtwork(rawTrack.user?.avatar_url);
        if (rawTrack.id != null && art) coverByTrackId.set(String(rawTrack.id), art);
      }
    }
    for (let i = 0; i < out.length; i++) {
      const pl = out[i]!;
      const coverId = firstTrackIdByPlaylist.get(pl.id);
      const art = coverId ? coverByTrackId.get(coverId) : undefined;
      if (art) out[i] = { ...pl, artworkUrl: art };
    }
  }
  return out;
}

export async function selections(): Promise<SoundCloudSelection[]> {
  const auth = await authState().catch(() => null);
  const res = await apiGet<{
    collection?: {
      id?: string;
      urn?: string;
      title?: string;
      description?: string | null;
      items?: { collection?: RawPlaylist[] };
    }[];
  }>('/mixed-selections', { limit: 15 }, Boolean(auth?.signedIn));

  return (res.collection ?? [])
    .map((sel) => {
      const seen = new Set<string>();
      const items = (sel.items?.collection ?? [])
        .map((p) => mapPlaylist(p, false))
        .filter((p): p is SoundCloudPlaylist => p !== null && !seen.has(p.id) && Boolean(seen.add(p.id)));
      if (!sel.title || !items.length) return null;
      return {
        id: String(sel.id ?? sel.urn ?? sel.title),
        title: sel.title,
        description: sel.description?.trim() || null,
        playlists: items,
      };
    })
    .filter((s): s is SoundCloudSelection => s !== null);
}

async function requireAuthUser(): Promise<{ id: string; name: string; handle: string; avatarUrl: string | null }> {
  const auth = await authState();
  if (!auth.signedIn || !auth.user) throw new SoundCloudAuthError('Sign in to SoundCloud first');
  return auth.user;
}

export async function libraryState(refresh = false): Promise<SoundCloudLibraryState> {
  const auth = await authState().catch(() => null);
  if (!auth?.signedIn || !auth.user) {
    return {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [],
    };
  }
  const userId = auth.user.id;
  if (
    !refresh &&
    cachedLibraryState &&
    cachedLibraryState.userId === userId &&
    Date.now() - cachedLibraryState.fetchedAt < LIBRARY_STATE_TTL_MS
  ) {
    return cachedLibraryState.value;
  }

  const fetchIdsWithMeta = async (path: string, limit = 200): Promise<{ ids: string[]; truncated: boolean }> => {
    const out: string[] = [];
    const seenHrefs = new Set<string>();
    let nextUrl: string | null = path;
    let truncated = false;
    for (let page = 0; page < 25 && nextUrl; page++) {
      const currentCursor = page === 0 ? null : nextUrl;
      const res: { collection?: (string | number)[]; next_href?: string | null } = await apiGet<{
        collection?: (string | number)[];
        next_href?: string | null;
      }>(nextUrl, page === 0 ? { limit, linked_partitioning: 1 } : {}, true).catch((err) => {
        if (page === 0 || err instanceof SoundCloudChallengeError) throw err;
        truncated = true;
        return { collection: [] as (string | number)[] };
      });
      const items = res.collection ?? [];
      for (const id of items) {
        const s = String(id).trim();
        if (s) out.push(s);
      }
      const candidate = nextApiCursor(items, res.next_href, currentCursor);
      if (!candidate || seenHrefs.has(candidate)) {
        nextUrl = null;
        break;
      }
      if (page === 24) truncated = true;
      seenHrefs.add(candidate);
      nextUrl = candidate;
    }
    return { ids: [...new Set(out)], truncated };
  };
  const fetchIds = async (path: string, limit = 200): Promise<string[]> => (await fetchIdsWithMeta(path, limit)).ids;

  const ownedErrors: unknown[] = [];
  const captureOwned = async <T,>(promise: Promise<T>): Promise<T> => {
    try {
      return await promise;
    } catch (error) {
      if (error instanceof SoundCloudChallengeError) throw error;
      ownedErrors.push(error);
      return [] as unknown as T;
    }
  };

  const [
    likedTrackIds,
    repostedTrackIds,
    regularLikedPlaylistIds,
    systemLikedPlaylistUrns,
    repostedPlaylistIds,
    followingRes,
    ownedPlaylists,
    libraryItems,
  ] = await Promise.all([
    fetchIds('/me/track_likes/ids'),
    fetchIds('/me/track_reposts/ids', 200),
    fetchIds('/me/playlist_likes/ids'),
    fetchIds('/me/system_playlist_likes/urns'),
    fetchIds('/me/playlist_reposts/ids', 200),
    fetchIdsWithMeta(`/users/${encodeURIComponent(userId)}/followings/ids`),
    captureOwned(fetchPaged<RawPlaylist>(`/users/${encodeURIComponent(userId)}/playlists`, { limit: 200 }, true, 10)),
    captureOwned(fetchPaged<{ playlist?: RawPlaylist }>('/me/library/all', { limit: 200 }, true, 5)),
  ]);
  const followingIds = followingRes.ids;
  if (ownedErrors.length === 2) {
    throw ownedErrors[0];
  }
  const likedPlaylistIds = [...new Set([...regularLikedPlaylistIds, ...systemLikedPlaylistUrns])];

  const ownedFromLibrary = libraryItems
    .map((entry) => entry.playlist)
    .filter((p): p is RawPlaylist => Boolean(p && p.id != null && p.user?.id != null && String(p.user.id) === userId))
    .map((p) => String(p.id));
  const ownedPlaylistIds = [
    ...new Set([
      ...ownedPlaylists.map((p) => (p.id != null ? String(p.id) : '')).filter(Boolean),
      ...ownedFromLibrary,
    ]),
  ];

  const state: SoundCloudLibraryState = {
    likedTrackIds,
    repostedTrackIds,
    likedPlaylistIds,
    repostedPlaylistIds,
    followingIds,
    ownedPlaylistIds,
    ...(followingRes.truncated ? { followingTruncated: true } : {}),
  };
  cachedLibraryState = { value: state, fetchedAt: Date.now(), userId };
  return state;
}

type RawChartCollection = {
  collection?: Array<{ track?: RawTrack } & RawTrack>;
  next_href?: string | null;
};

function dedupeChartTracks(entries: Array<{ track?: RawTrack } & RawTrack> | undefined): SoundCloudTrack[] {
  const seen = new Set<string>();
  return (entries ?? [])
    .map((entry) => mapTrack(entry.track ?? entry))
    .filter((t): t is SoundCloudTrack => {
      if (!t || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
}

export async function charts(
  kind: 'top' | 'trending' = 'top',
  genre = 'soundcloud:genres:all-music',
  limit = 30,
  offset = 0,
): Promise<SoundCloudChartsResult> {
  const slug = genre.replace(/^soundcloud:genres:/, '') || 'all-music';
  let lastError: unknown = null;
  const captureChartError = (err: unknown): null => {
    if (err instanceof SoundCloudChallengeError) throw err;
    lastError = err;
    return null;
  };

  // 1. Live SoundCloud /charts currently serves kind=trending for all-music (kind=top & genre charts return 404).
  if (slug === 'all-music' && kind === 'trending') {
    const res = await apiGet<RawChartCollection>(
      '/charts',
      { kind: 'trending', genre: 'soundcloud:genres:all-music', limit, offset, linked_partitioning: 1 },
      false,
    ).catch(captureChartError);
    const tracks = dedupeChartTracks(res?.collection);
    const rawCount = res?.collection?.length ?? 0;
    if (tracks.length > 0) {
      return { tracks, nextOffset: res?.next_href && rawCount > 0 ? offset + rawCount : null };
    }
  }

  // 2. For specific genres on page 0, /featured_tracks/:kind/:slug returns curated SoundCloud charts for supported genres.
  if (slug !== 'all-music' && offset === 0) {
    const featured = await apiGet<RawChartCollection>(
      `/featured_tracks/${encodeURIComponent(kind)}/${encodeURIComponent(slug)}`,
      { limit },
      false,
    ).catch(captureChartError);
    const rawEntries = (featured?.collection ?? []).map((entry) => entry.track ?? entry);
    if (rawEntries.length > 0) {
      const hydrated = await hydrateTracks(rawEntries);
      const seen = new Set<string>();
      const tracks = hydrated.filter((t) => {
        if (seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      });
      if (tracks.length > 0) {
        const sliced = tracks.slice(0, limit);
        // Only advertise a next page when /featured_tracks itself reports next_href;
        // do not silently switch sources to /search/tracks on page 2.
        return { tracks: sliced, nextOffset: featured?.next_href ? offset + rawEntries.length : null };
      }
    }
  }

  // 3. Universal v2 fallback via /search/tracks (popular or genre-filtered).
  const searchParams: Record<string, string | number | undefined> =
    slug === 'all-music'
      ? { q: '*', sort: kind === 'trending' ? 'newest' : 'popular', limit, offset, linked_partitioning: 1 }
      : {
          q: '*',
          'filter.genre_or_tag': slug,
          sort: kind === 'trending' ? 'newest' : 'popular',
          limit,
          offset,
          linked_partitioning: 1,
        };

  let res = await apiGetPublic<RawChartCollection>('/search/tracks', searchParams).catch(captureChartError);
  let tracks = dedupeChartTracks(res?.collection);

  if (!tracks.length && slug !== 'all-music') {
    const fallbackQuery = slug.replace(/[-_]/g, ' ');
    res = await apiGetPublic<RawChartCollection>(
      '/search/tracks',
      { q: fallbackQuery, sort: 'popular', limit, offset, linked_partitioning: 1 },
    ).catch(captureChartError);
    tracks = dedupeChartTracks(res?.collection);
  }

  if (!tracks.length && slug === 'all-music') {
    const trendingFallback = await apiGet<RawChartCollection>(
      '/charts',
      { kind: 'trending', genre: 'soundcloud:genres:all-music', limit, offset, linked_partitioning: 1 },
      false,
    ).catch(captureChartError);
    tracks = dedupeChartTracks(trendingFallback?.collection);
    res = trendingFallback;
  }

  if (!tracks.length && lastError) {
    throw lastError;
  }

  const rawCount = res?.collection?.length ?? 0;
  const nextOffset = res?.next_href && rawCount > 0 ? offset + rawCount : null;
  return { tracks, nextOffset };
}

async function getFollowingIdsForStream(userId: string): Promise<Set<string> | null> {
  if (
    cachedLibraryState &&
    cachedLibraryState.userId === userId &&
    !cachedLibraryState.value.followingTruncated &&
    Date.now() - cachedLibraryState.fetchedAt < LIBRARY_STATE_TTL_MS
  ) {
    return new Set(cachedLibraryState.value.followingIds);
  }
  if (
    cachedStreamFollowings &&
    cachedStreamFollowings.userId === userId &&
    Date.now() - cachedStreamFollowings.fetchedAt < LIBRARY_STATE_TTL_MS
  ) {
    return cachedStreamFollowings.ids;
  }
  try {
    const out = new Set<string>();
    const seenHrefs = new Set<string>();
    let nextUrl: string | null = `/users/${encodeURIComponent(userId)}/followings/ids`;
    let truncated = false;
    for (let page = 0; page < 25 && nextUrl; page++) {
      const currentCursor = page === 0 ? null : nextUrl;
      const res: { collection?: (string | number)[]; next_href?: string | null } = await apiGet<{
        collection?: (string | number)[];
        next_href?: string | null;
      }>(nextUrl, page === 0 ? { limit: 200, linked_partitioning: 1 } : {}, true);
      const items = res.collection ?? [];
      for (const id of items) {
        const s = String(id).trim();
        if (s) out.add(s);
      }
      const candidate = nextApiCursor(items, res.next_href, currentCursor);
      if (!candidate || seenHrefs.has(candidate)) {
        nextUrl = null;
        break;
      }
      if (page === 24) truncated = true;
      seenHrefs.add(candidate);
      nextUrl = candidate;
    }
    if (truncated) return null;
    cachedStreamFollowings = { ids: out, fetchedAt: Date.now(), userId };
    return out;
  } catch (err) {
    if (err instanceof SoundCloudChallengeError) throw err;
    return null;
  }
}

export async function streamFeed(
  limit = 35,
  cursor?: string | null,
): Promise<SoundCloudStreamFeedResult> {
  const auth = await authState();
  if (!auth.signedIn || !auth.user) {
    if (auth.problem) throw new SoundCloudAuthError(auth.problem);
    return { tracks: [], playlists: [], nextHref: null };
  }
  if (auth.problem && /session expired/i.test(auth.problem)) {
    throw new SoundCloudAuthError(auth.problem);
  }
  const hasCursor = typeof cursor === 'string' && cursor.trim().length > 0;
  const safeCursor = hasCursor ? normalizeApiCursor(cursor) : null;
  if (hasCursor && !safeCursor) {
    throw new Error('Invalid SoundCloud Stream pagination cursor');
  }

  const MAX_SELF_REPOST_HOPS = 4;
  const seenCursors = new Set<string>(safeCursor ? [safeCursor] : []);
  const rawEntries: RawActivityEntry[] = [];
  let currentCursor: string | null = safeCursor;
  let nextHref: string | null = null;
  const followedUserIds = await getFollowingIdsForStream(auth.user.id);
  let collected = collectActivity([], auth.user.id, followedUserIds);

  for (let hop = 0; hop <= MAX_SELF_REPOST_HOPS; hop++) {
    const path = currentCursor ?? '/stream';
    const params = currentCursor ? {} : { limit, linked_partitioning: 1 };
    const res = await apiGet<{ collection?: RawActivityEntry[]; next_href?: string | null }>(path, params, true);
    rawEntries.push(...(res.collection ?? []));
    nextHref = nextApiCursor(res.collection, res.next_href, currentCursor);
    collected = collectActivity(rawEntries, auth.user.id, followedUserIds);
    const qualifyingCount = collected.tracks.length + collected.playlists.length;
    // Advance past pages that became empty or short specifically because self-reposts were stripped.
    const needsRefill =
      collected.droppedSelfReposts > 0 &&
      nextHref !== null &&
      !seenCursors.has(nextHref) &&
      (qualifyingCount === 0 || (qualifyingCount < limit && hop < 1));
    if (!needsRefill) break;
    seenCursors.add(nextHref!);
    currentCursor = nextHref;
  }

  return {
    tracks: collected.tracks,
    playlists: collected.playlists,
    trackActivity: collected.trackActivity,
    playlistActivity: collected.playlistActivity,
    nextHref,
  };
}

export async function history(limit = 50): Promise<SoundCloudTrack[]> {
  const auth = await authState().catch(() => null);
  if (!auth?.signedIn || !auth.user) return [];
  const res = await apiGet<{ collection?: Array<{ track?: RawTrack } & RawTrack> }>(
    '/me/play-history/tracks',
    { limit },
    true,
  );
  const seen = new Set<string>();
  return (res.collection ?? [])
    .map((entry) => mapTrack(entry.track ?? entry))
    .filter((t): t is SoundCloudTrack => {
      if (!t || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
}

export async function recordPlay(trackId: string, contextUrn?: string | null): Promise<{ ok: boolean }> {
  const id = trackId.trim();
  if (!id) return { ok: false };
  const auth = await authState().catch(() => null);
  if (!auth?.signedIn || !auth.user) return { ok: false };
  const body: { track_urn: string; context_urn?: string } = {
    track_urn: `soundcloud:tracks:${id}`,
  };
  const trimmedContext = contextUrn?.trim();
  if (trimmedContext) body.context_urn = trimmedContext;
  await apiRequest('POST', '/me/play-history', {}, true, body, undefined, false);
  return { ok: true };
}

export async function reposts(
  limit?: number,
  cursor?: string | null,
): Promise<SoundCloudStreamFeedResult> {
  const auth = await authState().catch(() => null);
  if (!auth?.signedIn || !auth.user) return { tracks: [], playlists: [], nextHref: null };
  const safeCursor = normalizeApiCursor(cursor);
  let result: SoundCloudStreamFeedResult;
  if (cursor !== undefined || limit !== undefined) {
    const path = safeCursor ?? `/stream/users/${encodeURIComponent(auth.user.id)}/reposts`;
    const params = safeCursor ? {} : { limit: limit ?? 35, linked_partitioning: 1 };
    const res = await apiGet<{ collection?: RawActivityEntry[]; next_href?: string | null }>(path, params, true);
    const collected = collectActivity(res.collection);
    const nextHref = nextApiCursor(res.collection, res.next_href, safeCursor);
    result = { ...collected, nextHref };
  } else {
    const entries = await fetchPaged<RawActivityEntry>(
      `/stream/users/${encodeURIComponent(auth.user.id)}/reposts`,
      {},
      true,
      5,
    );
    result = { ...collectActivity(entries), nextHref: null };
  }

  if (safeCursor) return result;

  // Fallback/merge with /me/track_reposts/ids and /me/playlist_reposts/ids so
  // reposted tracks/albums/playlists show up even if /stream/users/:id/reposts lags or returns empty.
  const seenTrackIds = new Set(result.tracks.map((t) => t.id));
  const mergedTracks = [...result.tracks];
  const repostedTrackIds = await fetchPaged<string | number>('/me/track_reposts/ids', {}, true, 10)
    .then((list) => list.map((x) => String(x)).filter(Boolean))
    .catch(() => [] as string[]);
  const missingTrackIds = repostedTrackIds.filter((id) => !seenTrackIds.has(id)).slice(0, 100);
  for (let i = 0; i < missingTrackIds.length; i += 50) {
    const batch = missingTrackIds.slice(i, i + 50);
    const list = await apiGet<RawTrack[]>('/tracks', { ids: batch.join(',') }, true).catch(() => [] as RawTrack[]);
    for (const raw of list) {
      const mapped = mapTrack(raw);
      if (mapped && !seenTrackIds.has(mapped.id)) {
        seenTrackIds.add(mapped.id);
        mergedTracks.push(mapped);
      }
    }
  }

  const seenPlaylistIds = new Set(result.playlists.map((p) => p.id));
  const mergedPlaylists = [...result.playlists];
  const repostedPlaylistIds = await fetchPaged<string | number>('/me/playlist_reposts/ids', {}, true, 10)
    .then((list) => list.map((x) => String(x)).filter(Boolean))
    .catch(() => [] as string[]);
  const missingPlaylistIds = repostedPlaylistIds.filter((id) => !seenPlaylistIds.has(id)).slice(0, 20);
  for (let i = 0; i < missingPlaylistIds.length; i += 5) {
    const batch = missingPlaylistIds.slice(i, i + 5);
    const results = await Promise.all(
      batch.map((pid) => apiGet<RawPlaylist>(`/playlists/${encodeURIComponent(pid)}`, {}, true).catch(() => null)),
    );
    for (const rawPl of results) {
      const mapped = mapPlaylist(rawPl, false);
      if (mapped && !seenPlaylistIds.has(mapped.id)) {
        seenPlaylistIds.add(mapped.id);
        mergedPlaylists.push(mapped);
      }
    }
  }

  const hasKnownRepostIds = repostedTrackIds.length > 0 || repostedPlaylistIds.length > 0;
  const allKnownRepostsLoaded =
    hasKnownRepostIds &&
    mergedTracks.length >= repostedTrackIds.length &&
    mergedPlaylists.length >= repostedPlaylistIds.length;
  return {
    tracks: mergedTracks,
    playlists: mergedPlaylists,
    trackActivity: result.trackActivity,
    playlistActivity: result.playlistActivity,
    nextHref: allKnownRepostsLoaded ? null : result.nextHref,
  };
}

export async function following(): Promise<SoundCloudUser[]> {
  const auth = await authState().catch(() => null);
  if (!auth?.signedIn || !auth.user) return [];
  const raw = await fetchPaged<RawUser>(
    `/users/${encodeURIComponent(auth.user.id)}/followings`,
    {},
    true,
    10,
  );
  const seen = new Set<string>();
  return raw
    .map(mapUser)
    .filter((u) => {
      if (!u.id || seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    });
}

async function fetchUserRelationPage(
  userId: string,
  relation: 'followers' | 'followings',
  limit = 30,
  cursor?: string | null,
): Promise<SoundCloudUsersPage> {
  const safeCursor = normalizeApiCursor(cursor);
  const path = safeCursor ?? `/users/${encodeURIComponent(userId)}/${relation}`;
  const params = safeCursor ? {} : { limit, linked_partitioning: 1 };
  const res = await apiGetPublic<{ collection?: RawUser[]; next_href?: string | null }>(path, params);
  const seen = new Set<string>();
  const users = (res.collection ?? []).map(mapUser).filter((u) => {
    if (!u.id || seen.has(u.id)) return false;
    seen.add(u.id);
    return true;
  });
  const nextHref = nextApiCursor(res.collection, res.next_href, safeCursor);
  return { users, nextHref };
}

export async function followers(
  userId: string,
  limit = 30,
  cursor?: string | null,
): Promise<SoundCloudUsersPage> {
  return fetchUserRelationPage(userId, 'followers', limit, cursor);
}

export async function userFollowings(
  userId: string,
  limit = 30,
  cursor?: string | null,
): Promise<SoundCloudUsersPage> {
  return fetchUserRelationPage(userId, 'followings', limit, cursor);
}

export async function related(trackId: string, limit = 25): Promise<SoundCloudTrack[]> {
  const encoded = encodeURIComponent(trackId);
  const res = await apiGetPublic<{ collection?: RawTrack[] }>(`/tracks/${encoded}/related`, { limit, offset: 0 });
  const seen = new Set<string>();
  return (res.collection ?? []).map(mapTrack).filter((t): t is SoundCloudTrack => {
    if (!t || seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

export async function relatedArtists(userId: string, limit = 16): Promise<SoundCloudUser[]> {
  const encoded = encodeURIComponent(userId);
  const res = await apiGetPublic<{ collection?: RawUser[] }>(`/users/${encoded}/relatedartists`, { limit });
  const seen = new Set<string>();
  return (res.collection ?? []).map(mapUser).filter((u) => {
    if (!u.id || seen.has(u.id)) return false;
    seen.add(u.id);
    return true;
  });
}

export async function trackDetails(trackId: string): Promise<SoundCloudTrack> {
  const raw = await apiGetPublic<RawTrack>(`/tracks/${encodeURIComponent(trackId)}`);
  const mapped = mapTrack(raw);
  if (!mapped) throw new Error('Track not found');
  return mapped;
}

export function downsampleWaveform(samples: number[], height = 140, targetBars = 150): number[] {
  if (!Array.isArray(samples) || samples.length === 0 || targetBars <= 0) return [];
  const maxVal = height > 0 ? height : 140;
  const count = Math.min(targetBars, samples.length);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * samples.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / count));
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (let j = start; j < end; j++) {
      const v = Number(samples[j]);
      if (!Number.isFinite(v) || v < 0) continue;
      if (v > peak) peak = v;
      sum += v;
      n++;
    }
    const blended = n > 0 ? peak * 0.65 + (sum / n) * 0.35 : 0;
    out.push(Math.max(0.08, Math.min(1, Number((blended / maxVal).toFixed(3)))));
  }
  return out;
}

function normalizeWaveformJsonUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl.replace(/^http:\/\//i, 'https://'));
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (host !== 'sndcdn.com' && !host.endsWith('.sndcdn.com')) return null;
    if (url.pathname.toLowerCase().endsWith('.png')) {
      url.pathname = url.pathname.replace(/\.png$/i, '.json');
    }
    if (!url.pathname.toLowerCase().endsWith('.json')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function waveform(trackId: string, waveformUrl?: string | null): Promise<number[]> {
  let candidate = normalizeWaveformJsonUrl(waveformUrl);
  if (!candidate) {
    const details = await trackDetails(trackId).catch(() => null);
    candidate = normalizeWaveformJsonUrl(details?.waveformUrl);
  }
  if (!candidate) return [];
  try {
    const res = await fetch(candidate, { credentials: 'omit', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return [];
    const data = (await res.json()) as { height?: number; samples?: number[] };
    return downsampleWaveform(data.samples ?? [], data.height ?? 140, 150);
  } catch {
    return [];
  }
}

interface RawComment {
  id?: number | string;
  body?: string | null;
  timestamp?: number | null;
  created_at?: string | null;
  user?: RawUser | null;
}

export async function comments(
  trackId: string,
  limit = 60,
  cursor?: string | null,
): Promise<SoundCloudCommentsResult> {
  const safeCursor = normalizeApiCursor(cursor);
  const path = safeCursor ?? `/tracks/${encodeURIComponent(trackId)}/comments`;
  const params = safeCursor ? {} : { limit, threaded: 0, linked_partitioning: 1 };
  const res = await apiGetPublic<{ collection?: RawComment[]; next_href?: string | null }>(path, params);
  const mapped: SoundCloudComment[] = [];
  for (const raw of res.collection ?? []) {
    const id = raw.id != null ? String(raw.id) : '';
    const body = raw.body?.trim() ?? '';
    if (!id || !body) continue;
    mapped.push({
      id,
      body,
      author: raw.user?.username?.trim() || raw.user?.permalink?.trim() || 'Listener',
      authorId: raw.user?.id != null ? String(raw.user.id) : null,
      authorAvatarUrl: upgradeArtwork(raw.user?.avatar_url),
      timestampMs: typeof raw.timestamp === 'number' && raw.timestamp >= 0 ? Math.round(raw.timestamp) : null,
      createdAt: raw.created_at?.trim() || null,
    });
  }
  const nextHref = nextApiCursor(res.collection, res.next_href, safeCursor);
  return { comments: mapped, nextHref };
}

export async function postComment(
  trackId: string,
  body: string,
  timestampMs?: number | null,
): Promise<SoundCloudComment> {
  const me = await requireAuthUser();
  const text = body.trim();
  if (!text) throw new Error('Comment cannot be empty');
  if (text.length > 1000) throw new Error('Comment cannot exceed 1000 characters');
  const formParams: Record<string, string> = { body: text };
  if (typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs >= 0) {
    formParams.timestamp = String(Math.round(timestampMs));
  }
  let raw: RawComment;
  try {
    raw = await apiRequest<RawComment>(
      'POST',
      `/tracks/${encodeURIComponent(trackId)}/comments`,
      {},
      true,
      undefined,
      formParams,
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes('403')) {
      const details = await apiGet<{ commentable?: boolean }>(
        `/tracks/${encodeURIComponent(trackId)}`,
        {},
        true,
      ).catch(() => null);
      if (details?.commentable === false) {
        throw new Error('Comments are disabled for this track');
      }
    }
    throw err;
  }
  return {
    id: raw?.id != null ? String(raw.id) : String(Date.now()),
    body: raw?.body?.trim() || text,
    author: raw?.user?.username?.trim() || raw?.user?.permalink?.trim() || me.name,
    authorId: raw?.user?.id != null ? String(raw.user.id) : me.id,
    authorAvatarUrl: upgradeArtwork(raw?.user?.avatar_url) ?? me.avatarUrl ?? null,
    timestampMs:
      typeof raw?.timestamp === 'number' && raw.timestamp >= 0
        ? Math.round(raw.timestamp)
        : typeof timestampMs === 'number' && timestampMs >= 0
          ? Math.round(timestampMs)
          : null,
    createdAt: raw?.created_at?.trim() || new Date().toISOString(),
  };
}

function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('SoundCloud API HTTP 404');
}

export async function setTrackLike(trackId: string, liked: boolean): Promise<{ ok: boolean }> {
  const me = await requireAuthUser();
  try {
    await apiRequest(
      liked ? 'PUT' : 'DELETE',
      `/users/${encodeURIComponent(me.id)}/track_likes/${encodeURIComponent(trackId)}`,
      {},
      true,
    );
  } catch (err) {
    // Unliking a track that is already absent from likes returns 404 {}.
    if (!liked && isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}

export async function setTrackRepost(trackId: string, reposted: boolean): Promise<{ ok: boolean }> {
  await requireAuthUser();
  try {
    await apiRequest(
      reposted ? 'PUT' : 'DELETE',
      `/me/track_reposts/${encodeURIComponent(trackId)}`,
      {},
      true,
    );
  } catch (err) {
    if (!reposted && isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}

export async function setPlaylistLike(playlistId: string, liked: boolean): Promise<{ ok: boolean }> {
  const me = await requireAuthUser();
  const path = isSystemPlaylistId(playlistId)
    ? `/users/${encodeURIComponent(me.id)}/system_playlist_likes/${encodeURIComponent(playlistId)}`
    : `/users/${encodeURIComponent(me.id)}/playlist_likes/${encodeURIComponent(playlistId)}`;
  try {
    await apiRequest(liked ? 'PUT' : 'DELETE', path, {}, true);
  } catch (err) {
    if (!liked && isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}

export async function setPlaylistRepost(playlistId: string, reposted: boolean): Promise<{ ok: boolean }> {
  await requireAuthUser();
  try {
    await apiRequest(
      reposted ? 'PUT' : 'DELETE',
      `/me/playlist_reposts/${encodeURIComponent(playlistId)}`,
      {},
      true,
    );
  } catch (err) {
    if (!reposted && isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}

const FOLLOWS_SIGNATURE_SECRET = '5Dpr3ubBw8LFtbvQcd4Hx6hU';
const FOLLOWS_SIGNATURE_VERSION = '1';

function requestUserAgent(): string {
  const runtime = (globalThis as { browser?: { runtime?: { getUserAgent?: () => string } } }).browser?.runtime;
  return runtime?.getUserAgent?.() ?? (typeof navigator !== 'undefined' ? navigator.userAgent : 'Mozilla/5.0');
}

export function computeFollowSignature(
  currentUserId: string,
  targetUserId: string,
  clientId: string,
  userAgent: string = requestUserAgent(),
): string {
  const uaParts = userAgent.split(/[ /]/);
  const firstLen = uaParts[0]?.length ?? 0;
  const uaToken = uaParts.length > 0 ? (uaParts[firstLen % uaParts.length] ?? '') : '';
  const raw =
    FOLLOWS_SIGNATURE_VERSION +
    FOLLOWS_SIGNATURE_SECRET +
    clientId +
    FOLLOWS_SIGNATURE_SECRET +
    targetUserId +
    currentUserId +
    uaToken;
  const bytes = new TextEncoder().encode(raw);
  let hash = 7996111;
  for (let i = 0; i < bytes.length; i++) {
    hash = (hash >> 1) + ((1 & hash) << 23);
    hash += bytes[i]!;
    hash &= 16777215;
  }
  return `${FOLLOWS_SIGNATURE_VERSION}:${hash.toString(16)}`;
}

export async function setFollow(userId: string, follow: boolean): Promise<{ ok: boolean }> {
  const me = await requireAuthUser();
  const ua = requestUserAgent();
  try {
    await apiRequest(
      follow ? 'POST' : 'DELETE',
      `/me/followings/${encodeURIComponent(userId)}`,
      follow ? (clientId) => ({ signature: computeFollowSignature(me.id, userId, clientId, ua) }) : {},
      true,
    );
  } catch (err) {
    if (!follow && isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}

function numericTrackIds(ids: string[]): number[] {
  return ids.map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0);
}

export async function createPlaylist(
  title: string,
  sharing: 'public' | 'private' = 'public',
  trackIds: string[] = [],
): Promise<SoundCloudPlaylist> {
  await requireAuthUser();
  const res = await apiRequest<RawPlaylist>(
    'POST',
    '/playlists',
    {},
    true,
    {
      playlist: {
        title: title.trim(),
        sharing,
        tracks: numericTrackIds(trackIds),
      },
    },
  );
  invalidateLibraryCache();
  const mapped = mapPlaylist(res, true);
  if (!mapped) throw new Error('Failed to create SoundCloud playlist');
  return mapped;
}

export async function updatePlaylistTracks(
  playlistId: string,
  opts: { trackIds?: string[]; addTrackIds?: string[]; removeTrackId?: string },
): Promise<SoundCloudPlaylist> {
  await requireAuthUser();
  // Always read the current playlist before PUTting a full replacement list so
  // we refuse to overwrite a playlist whose server response is truncated.
  const existing = await apiGet<RawPlaylist>(`/playlists/${encodeURIComponent(playlistId)}`, {}, true);
  const rawTracks = existing.tracks ?? [];
  const rawCount =
    typeof existing.track_count === 'number' && Number.isFinite(existing.track_count)
      ? existing.track_count
      : null;
  const existingIds = rawTracks.map((t) => String(t.id ?? '')).filter(Boolean);
  if ((rawCount !== null && rawTracks.length < rawCount) || existingIds.length < rawTracks.length) {
    throw new Error(
      `Cannot edit this playlist safely because SoundCloud returned an incomplete track list (${existingIds.length} of ${rawCount ?? rawTracks.length} tracks).`,
    );
  }

  let nextIds: string[];
  if (opts.trackIds !== undefined) {
    nextIds = opts.trackIds;
  } else {
    nextIds = [...existingIds];
    if (opts.addTrackIds?.length) {
      const present = new Set(nextIds);
      for (const id of opts.addTrackIds) {
        if (!present.has(id)) {
          present.add(id);
          nextIds.push(id);
        }
      }
    }
    if (opts.removeTrackId) {
      nextIds = nextIds.filter((id) => id !== opts.removeTrackId);
    }
  }

  const res = await apiRequest<RawPlaylist>(
    'PUT',
    `/playlists/${encodeURIComponent(playlistId)}`,
    {},
    true,
    { playlist: { tracks: numericTrackIds(nextIds) } },
  );
  invalidateLibraryCache();
  // SoundCloud's live PUT /playlists/:id sometimes returns a sparse object without
  // tracks, owner, or sharing metadata. Re-fetch when tracks/metadata are missing.
  const sparse =
    (nextIds.length > 0 && !(res?.tracks?.length)) ||
    (!res?.user && !res?.sharing);
  if (sparse) {
    const fresh = await playlist(playlistId).catch(() => null);
    if (fresh && (nextIds.length === 0 || (fresh.tracks?.length ?? 0) > 0 || fresh.trackCount > 0)) {
      return nextIds.length === 0 ? { ...fresh, tracks: [], trackCount: 0 } : fresh;
    }
  }
  const tracks = await hydrateTracks(res?.tracks ?? []);
  const mapped = mapPlaylist({ ...res, tracks: [] }, false);
  if (!mapped) throw new Error('Failed to update SoundCloud playlist');
  return {
    ...mapped,
    artworkUrl: playlistArtwork(res, tracks),
    trackCount: nextIds.length === 0 ? 0 : (tracks.length || mapped.trackCount),
    tracks: nextIds.length === 0 ? [] : tracks,
  };
}

export async function renamePlaylist(
  playlistId: string,
  title: string,
  description?: string,
  sharing?: 'public' | 'private',
): Promise<SoundCloudPlaylist> {
  await requireAuthUser();
  const res = await apiRequest<RawPlaylist>(
    'PUT',
    `/playlists/${encodeURIComponent(playlistId)}`,
    {},
    true,
    {
      playlist: {
        title: title.trim(),
        ...(description !== undefined ? { description } : {}),
        ...(sharing ? { sharing } : {}),
      },
    },
  );
  invalidateLibraryCache();
  const sparse =
    !res?.sharing ||
    (description !== undefined && res?.description === undefined) ||
    !res?.user;
  if (sparse) {
    const fresh = await playlist(playlistId).catch(() => null);
    if (fresh) return fresh;
  }
  const mapped = mapPlaylist(res, false);
  if (!mapped) throw new Error('Failed to update SoundCloud playlist');
  return mapped;
}

export async function deletePlaylist(playlistId: string): Promise<{ ok: boolean }> {
  await requireAuthUser();
  try {
    await apiRequest('DELETE', `/playlists/${encodeURIComponent(playlistId)}`, {}, true);
  } catch (err) {
    // SoundCloud read replicas can briefly lag after deletion, so a repeat DELETE
    // or a delete of an already-removed playlist returns 404.
    if (isNotFoundError(err)) {
      invalidateLibraryCache();
      return { ok: true };
    }
    throw err;
  }
  invalidateLibraryCache();
  return { ok: true };
}
