import type {
  DetectedExtension,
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
  SoundCloudStreamActivity,
  SoundCloudStreamFeedResult,
  SoundCloudStreamFormat,
  SoundCloudStreamReposter,
  SoundCloudTrack,
  SoundCloudUser,
  SoundCloudUsersPage,
} from '@bitchord/shared/bridge';
import { useAddons } from '@/addons/store';
import type { MusicItem, Track } from '@/data/music/types';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudSupported } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import {
  applyLibraryStateGuards,
  applyPlaylistDetailGuards,
  applyPlaylistsGuards,
  applyPlaylistSummaryGuards,
  applyRepostsGuards,
  applyStreamFeedGuards,
  applyTrackGuards,
  applyUserProfileGuards,
  clearSoundCloudMutationGuards,
  filterDeletedSoundCloudPlaylists as filterDeletedGuard,
  isPlaylistDeletedByGuard,
  markDeletedPlaylistGuard,
  releaseDeletedPlaylistGuard,
} from './mutationGuards';

export const SOUNDCLOUD_CONFIG_ID = 'soundcloud';
const SC_PREFIX = `src:${SOUNDCLOUD_CONFIG_ID}::`;

export const SOUNDCLOUD_STREAM_SOURCE = {
  title: 'SoundCloud Stream',
  type: 'library' as const,
  id: 'sc:stream',
};

/** Upload age window within which a track/playlist displays the `NEW` badge. */
export const STREAM_NEW_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export function formatSoundCloudTrackCount(count: number): string {
  return count === 1 ? '1 track' : `${count} tracks`;
}

export const soundCloudTrackKey = (trackId: string) => `${SC_PREFIX}${trackId}`;
export const isSoundCloudKey = (key: string) => key.startsWith(SC_PREFIX);
export const soundCloudTrackIdOf = (key: string) => (isSoundCloudKey(key) ? key.slice(SC_PREFIX.length) : null);

/** Cached per-track SoundCloud metadata for context menus (permalink sharing, artist page navigation, duration, Song Info). */
const trackMetaCache = new Map<string, SoundCloudTrack>();

/** Cached per-playlist/album SoundCloud metadata for instant optimistic library/repost/profile updates. */
const playlistMetaCache = new Map<string, SoundCloudPlaylist>();

function currentSoundCloudUser(): { id: string | null; name: string | null } {
  const user = queryClient.getQueryData<SoundCloudAuthState>(['soundcloud', 'auth'])?.user;
  return { id: user?.id ?? null, name: user?.name ?? null };
}

export function markSoundCloudPlaylistDeleted(playlistId: string): void {
  if (!playlistId) return;
  playlistMetaCache.delete(playlistId);
  markDeletedPlaylistGuard(playlistId);
}

export function clearSoundCloudPlaylistTombstone(playlistId: string): void {
  releaseDeletedPlaylistGuard(playlistId);
}

export function filterDeletedSoundCloudPlaylists(list: SoundCloudPlaylist[]): SoundCloudPlaylist[] {
  return filterDeletedGuard(list);
}

export function rememberSoundCloudTrack(track: SoundCloudTrack): void {
  const key = soundCloudTrackKey(track.id);
  if (trackMetaCache.has(key)) trackMetaCache.delete(key);
  if (trackMetaCache.size >= 10_000) {
    const oldest = trackMetaCache.keys().next();
    if (!oldest.done) trackMetaCache.delete(oldest.value);
  }
  trackMetaCache.set(key, track);
}

export function getSoundCloudTrackMeta(key: string): SoundCloudTrack | null {
  return trackMetaCache.get(key) ?? null;
}

export function rememberSoundCloudPlaylist(playlist: SoundCloudPlaylist): void {
  if (!playlist.id || playlist.id === 'likes') return;
  if (playlistMetaCache.size > 2_000) playlistMetaCache.clear();
  const prev = playlistMetaCache.get(playlist.id);
  playlistMetaCache.set(playlist.id, prev ? { ...prev, ...playlist, tracks: playlist.tracks ?? prev.tracks } : playlist);
}

export function getSoundCloudPlaylistMeta(playlistId: string): SoundCloudPlaylist | null {
  return playlistMetaCache.get(playlistId) ?? null;
}

export function forgetSoundCloudPlaylistMeta(playlistId: string): void {
  playlistMetaCache.delete(playlistId);
}

/** Clears every SoundCloud metadata map and account-scoped query cache on sign-out or account switch. */
export function resetSoundCloudAccountCaches(refetchActive = true): void {
  trackMetaCache.clear();
  playlistMetaCache.clear();
  clearSoundCloudMutationGuards();
  const isAccountQuery = (query: { queryKey: readonly unknown[] }) =>
    query.queryKey[0] === 'soundcloud' && query.queryKey[1] !== 'auth';
  void queryClient.cancelQueries({ predicate: isAccountQuery });
  if (refetchActive) {
    void queryClient.resetQueries({ predicate: isAccountQuery });
  } else {
    queryClient.removeQueries({ predicate: isAccountQuery });
  }
}

function bridge() {
  const extension = queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey);
  if (!extension) throw new Error('The BitChord extension is not installed');
  if (!soundCloudSupported(extension)) throw new Error('Update the BitChord extension for SoundCloud');
  return extension.bridge;
}

export function parseSoundCloudTimestampSec(url: string | null | undefined): number | null {
  const raw = url?.trim();
  if (!raw) return null;
  const hashIndex = raw.indexOf('#');
  if (hashIndex < 0) return null;
  const fragment = raw.slice(hashIndex + 1).trim();
  if (!fragment) return null;
  const match = /(?:^|[&?])t=([0-9hms:]+)/i.exec(fragment);
  const value = match?.[1]?.toLowerCase();
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const sec = Number(value);
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  }
  if (value.includes(':')) {
    const parts = value.split(':').map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    const sec =
      parts.length === 2
        ? parts[0]! * 60 + parts[1]!
        : parts.length === 3
          ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
          : 0;
    return sec > 0 ? sec : null;
  }
  const h = Number(/(\d+)h/.exec(value)?.[1] ?? 0);
  const m = Number(/(\d+)m/.exec(value)?.[1] ?? 0);
  const s = Number(/(\d+)s/.exec(value)?.[1] ?? 0);
  const total = h * 3600 + m * 60 + s;
  return total > 0 ? total : null;
}

export function isSoundCloudUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return host === 'soundcloud.com' || host.endsWith('.soundcloud.com') || host === 'on.soundcloud.com';
  } catch {
    return false;
  }
}

const SINGLE_SUFFIX_RE = /\s*[-–—]\s*single\s*$/i;

/**
 * Strips SoundCloud distributor-fabricated `"<Title> - Single"` strings so the
 * Album column only shows genuine album/EP titles instead of repeating the track title.
 */
export function normalizeSoundCloudAlbumTitle(
  rawAlbumTitle: string | null | undefined,
  trackTitle: string,
): string | null {
  const trimmed = rawAlbumTitle?.trim();
  if (!trimmed) return null;
  if (SINGLE_SUFFIX_RE.test(trimmed)) {
    const base = trimmed.replace(SINGLE_SUFFIX_RE, '').trim().toLowerCase();
    const titleNorm = trackTitle.trim().toLowerCase();
    if (!base || base === titleNorm) return null;
  }
  return trimmed;
}

export function soundCloudTrackToTrack(track: SoundCloudTrack, index: number | null = null): Track {
  rememberSoundCloudTrack(track);
  const albumTitle = normalizeSoundCloudAlbumTitle(track.publisherMetadata?.albumTitle, track.title);
  return {
    videoId: soundCloudTrackKey(track.id),
    title: track.title,
    artists: [{ name: track.artist, id: track.artistId ? `sc:${track.artistId}` : null }],
    album: albumTitle ? { name: albumTitle, id: null } : null,
    durationSec: track.durationSec,
    explicit: track.publisherMetadata?.explicit === true,
    preview: track.snipped,
    thumbnail: track.artworkUrl,
    index,
    plays: track.snipped
      ? 'SoundCloud · Preview'
      : track.playbackCount != null
        ? `${formatCount(track.playbackCount)} plays`
        : 'SoundCloud',
  };
}

export function soundCloudTrackToMusicItem(track: SoundCloudTrack): MusicItem {
  rememberSoundCloudTrack(track);
  return {
    kind: 'song',
    id: soundCloudTrackKey(track.id),
    title: track.title,
    subtitle: track.snipped ? `${track.artist} · Preview` : track.artist,
    artists: [{ name: track.artist, id: track.artistId ? `sc:${track.artistId}` : null }],
    album: null,
    thumbnail: track.artworkUrl,
    wide: false,
    durationSec: track.durationSec,
    explicit: track.publisherMetadata?.explicit === true,
    preview: track.snipped,
  };
}

export function parseSoundCloudTags(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  const matches = raw.match(/"[^"]+"|\S+/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of matches) {
    const clean = token.trim().replace(/^"|"$/g, '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function formatSoundCloudLicense(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  switch (value.toLowerCase()) {
    case 'all-rights-reserved':
      return 'All Rights Reserved';
    case 'cc-by':
      return 'Creative Commons BY';
    case 'cc-by-sa':
      return 'Creative Commons BY-SA';
    case 'cc-by-nd':
      return 'Creative Commons BY-ND';
    case 'cc-by-nc':
      return 'Creative Commons BY-NC';
    case 'cc-by-nc-sa':
      return 'Creative Commons BY-NC-SA';
    case 'cc-by-nc-nd':
      return 'Creative Commons BY-NC-ND';
    case 'cc0':
    case 'public-domain':
      return 'Public Domain (CC0)';
    default:
      return value.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  }
}

export function filterVisibleSoundCloudTracks(
  tracks: SoundCloudTrack[],
  hidePreviews = useAddons.getState().hideSoundCloudPreviews,
): SoundCloudTrack[] {
  return hidePreviews ? tracks.filter((t) => !t.snipped) : tracks;
}

function parseTimeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Resolve a track's publish timestamp for Stream ordering.
 * Prefer `displayDate` over `releaseDate` because SoundCloud stores date-only
 * `release_date` values at midnight UTC (`T00:00:00Z`), which can sort older
 * than a track published later that same day or the day before.
 */
function rawReposterActors(act: SoundCloudStreamActivity | undefined): SoundCloudStreamReposter[] {
  if (!act) return [];
  if (act.byActors && act.byActors.length > 0) {
    return act.byActors
      .filter((a) => Boolean(a?.name?.trim()))
      .map((a) => ({ id: a.id?.trim() || null, name: a.name.trim() }));
  }
  if (act.byList && act.byList.length > 0) {
    return act.byList
      .filter(Boolean)
      .map((name, idx) => ({ id: idx === 0 ? act.byId?.trim() || null : null, name: name.trim() }));
  }
  if (act.kind === 'repost' && act.by?.trim()) {
    return [{ id: act.byId?.trim() || null, name: act.by.trim() }];
  }
  return [];
}

/**
 * Returns non-self reposters with artist IDs when known, preferring ID exclusion
 * over display-name exclusion so renamed accounts or name collisions behave accurately.
 */
export function getSoundCloudReposterActors(
  act: SoundCloudStreamActivity | undefined,
  excludeName: string | null | undefined,
  excludeUserId?: string | null,
): SoundCloudStreamReposter[] {
  const raw = rawReposterActors(act);
  const myId = excludeUserId?.trim() || '';
  const excluded = excludeName?.trim().toLowerCase() || '';
  if (!myId && !excluded) return raw;
  return raw.filter((actor) => {
    if (myId && actor.id) return actor.id !== myId;
    if (excluded) return actor.name.toLowerCase() !== excluded;
    return true;
  });
}

export function getSoundCloudReposters(
  act: SoundCloudStreamActivity | undefined,
  excludeName: string | null | undefined,
  excludeUserId?: string | null,
): string[] {
  return getSoundCloudReposterActors(act, excludeName, excludeUserId).map((a) => a.name);
}

export function formatSoundCloudReposters(names: string[], prefix = 'Reposted'): string {
  if (names.length === 0) return prefix;
  if (names.length === 1) return `${prefix} by ${names[0]}`;
  if (names.length === 2) return `${prefix} by ${names[0]} and ${names[1]}`;
  return `${prefix} by ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function isOtherSoundCloudRepost(
  act: SoundCloudStreamActivity | undefined,
  excludeName: string | null | undefined,
  excludeUserId?: string | null,
): boolean {
  if (!act) return false;
  const others = getSoundCloudReposterActors(act, excludeName, excludeUserId);
  if (others.length > 0) return true;
  const rawCount = rawReposterActors(act).length;
  return act.kind === 'repost' && rawCount === 0;
}

export type SoundCloudStreamCategory = 'upload' | 'repost' | 'self-repost';

/**
 * Disjoint classification for SoundCloud Stream items so `Uploads + Reposts <= All`
 * (and `Uploads + Reposts === All` whenever there are no self-only reposts).
 */
export function classifySoundCloudStreamItem(
  act: SoundCloudStreamActivity | undefined,
  excludeName: string | null | undefined,
  excludeUserId?: string | null,
): SoundCloudStreamCategory {
  if (!act || act.kind === 'upload') return 'upload';
  return isOtherSoundCloudRepost(act, excludeName, excludeUserId) ? 'repost' : 'self-repost';
}

export function streamTrackReleaseTimeMs(
  track: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return (
    parseTimeMs(track.displayDate) ??
    parseTimeMs(track.releaseDate) ??
    parseTimeMs(track.createdAt) ??
    parseTimeMs(activity?.at) ??
    0
  );
}

/** Activity timestamp (upload or repost event time) for Stream ordering & age badges. */
export function streamTrackActivityTimeMs(
  track: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return parseTimeMs(activity?.at) ?? streamTrackReleaseTimeMs(track, undefined);
}

export function streamPlaylistReleaseTimeMs(
  playlist: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return (
    parseTimeMs(playlist.displayDate) ??
    parseTimeMs(playlist.releaseDate) ??
    parseTimeMs(playlist.createdAt) ??
    parseTimeMs(activity?.at) ??
    0
  );
}

export function streamPlaylistActivityTimeMs(
  playlist: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return parseTimeMs(activity?.at) ?? streamPlaylistReleaseTimeMs(playlist, undefined);
}

/**
 * Canonical Stream sort timestamp:
 * - For uploads: exact real release/publish time (`displayDate` > `releaseDate` > `createdAt` > `activity.at`).
 * - For reposts: exact repost event time (`activity.at` > release time fallback).
 *
 * Keeps `Uploads` and `Reposts` as exact subsequences of `All` across all Stream surfaces.
 */
export function streamTrackSortTimeMs(
  track: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  if (activity?.kind === 'repost') {
    return streamTrackActivityTimeMs(track, activity);
  }
  return streamTrackReleaseTimeMs(track, activity);
}

export function streamPlaylistSortTimeMs(
  playlist: { displayDate?: string | null; releaseDate?: string | null; createdAt?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  if (activity?.kind === 'repost') {
    return streamPlaylistActivityTimeMs(playlist, activity);
  }
  return streamPlaylistReleaseTimeMs(playlist, activity);
}

export function mergeSoundCloudTrack(prev: SoundCloudTrack, next: SoundCloudTrack): SoundCloudTrack {
  const prevMod = parseTimeMs(prev.lastModified) ?? 0;
  const nextMod = parseTimeMs(next.lastModified) ?? 0;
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

export function mergeSoundCloudPlaylist(prev: SoundCloudPlaylist, next: SoundCloudPlaylist): SoundCloudPlaylist {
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

export function compareSoundCloudIdsDesc(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const ba = BigInt(a);
    const bb = BigInt(b);
    if (bb > ba) return 1;
    if (bb < ba) return -1;
    return 0;
  }
  if (b > a) return 1;
  if (b < a) return -1;
  return 0;
}

function sanitizeActivityForUser(
  act: SoundCloudStreamActivity,
  excludeName: string | null | undefined,
  excludeUserId?: string | null,
): SoundCloudStreamActivity {
  const myId = excludeUserId?.trim() || '';
  const excluded = excludeName?.trim().toLowerCase() || '';
  if (!myId && !excluded) return act;
  const filteredActors = rawReposterActors(act).filter((actor) => {
    if (myId && actor.id) return actor.id !== myId;
    if (excluded) return actor.name.toLowerCase() !== excluded;
    return true;
  });
  const names = filteredActors.map((a) => a.name);
  if (act.kind === 'upload') {
    if (filteredActors.length === rawReposterActors(act).length) return act;
    return { ...act, byActors: filteredActors, byList: names };
  }
  const primaryMatchesSelf = Boolean(
    (myId && act.byId && act.byId.trim() === myId) || (!act.byId && excluded && act.by?.trim().toLowerCase() === excluded),
  );
  if (!primaryMatchesSelf && filteredActors.length === rawReposterActors(act).length) return act;
  const nextPrimary = filteredActors[0] ?? null;
  return {
    ...act,
    by: nextPrimary?.name ?? null,
    byId: nextPrimary?.id ?? null,
    byActors: filteredActors,
    byList: names,
  };
}

export function mergeSoundCloudStreamActivity(
  prev: SoundCloudStreamActivity | undefined,
  next: SoundCloudStreamActivity,
): SoundCloudStreamActivity {
  const prevMs = parseTimeMs(prev?.at) ?? 0;
  const nextMs = parseTimeMs(next.at) ?? 0;
  // Direct upload metadata always beats repost metadata (keeping non-self reposters in
  // byList/byActors) so tracks from followed artists stay under Uploads even when reposted
  // later. Among same-kind entries, the newer timestamp wins.
  const winner = !prev
    ? next
    : next.kind === 'upload' && prev.kind === 'repost'
      ? next
      : prev.kind === 'upload' && next.kind === 'repost'
        ? prev
        : nextMs > prevMs
          ? next
          : prev;
  const loser = !prev ? undefined : winner === next ? prev : next;

  const actors: SoundCloudStreamReposter[] = [];
  const names: string[] = [];
  const pushActor = (candidate: SoundCloudStreamReposter, preferName = false) => {
    const name = candidate.name.trim();
    if (!name) return;
    const id = candidate.id?.trim() || null;
    const existingIdx = actors.findIndex((existing) =>
      id && existing.id ? existing.id === id : existing.name.toLowerCase() === name.toLowerCase(),
    );
    if (existingIdx < 0) {
      actors.push({ id, name });
      if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) names.push(name);
      return;
    }
    const existing = actors[existingIdx]!;
    if (preferName && existing.name !== name) {
      const oldName = existing.name;
      actors[existingIdx] = { id: existing.id ?? id, name };
      const nameIdx = names.findIndex((n) => n.toLowerCase() === oldName.toLowerCase());
      if (nameIdx >= 0) names[nameIdx] = name;
    } else if (!existing.id && id) {
      actors[existingIdx] = { ...existing, id };
    }
  };
  if (winner.kind === 'repost' && winner.by?.trim()) {
    pushActor({ id: winner.byId?.trim() || null, name: winner.by.trim() }, true);
  }
  for (const candidate of rawReposterActors(winner)) {
    pushActor(candidate, true);
  }
  if (loser) {
    for (const candidate of rawReposterActors(loser)) {
      pushActor(candidate, false);
    }
  }
  const extra = actors.length > 0 ? { byList: names, byActors: actors } : {};
  return { ...winner, ...extra };
}

/**
 * Client-side timeout budget for serialized SoundCloud writes.
 *
 * Timeout contract (paired with `desktop/src/soundcloudBridge.ts`):
 * - Desktop `writeQueue` enforces `DEFAULT_WRITE_BUDGET_MS` (45 s total: queue wait +
 *   `PAGE_READY_TIMEOUT_MS` 12 s + `REQUEST_TIMEOUT_MS` 15 s + 2 s outer grace).
 * - If a write's budget expires before `fetch()` executes, desktop returns
 *   `abortedBeforeSend: true` (never executed, never falls back to direct `fetch()`),
 *   allowing an honest UI rollback.
 * - Client write calls wait up to `WRITE_TIMEOUT_MS` (60 s) so a queued write never
 *   times out client-side while the desktop executor later executes it.
 */
export const SOUNDCLOUD_WRITE_TIMEOUT_MS = 60_000;
const SOUNDCLOUD_TELEMETRY_TIMEOUT_MS = 30_000;

export interface CollectSoundCloudStreamOptions {
  currentUserId?: string | null;
  currentUserName?: string | null;
  /** Complete (non-truncated) set of followed artist IDs for deterministic intrinsic classification. */
  followedUserIds?: Iterable<string> | null;
}

/**
 * Deterministic intrinsic classification for Stream items:
 * When the uploader is in the user's followed-artist set, the item is ALWAYS classified
 * as `'upload'` (preserving any non-self reposters for `"Also reposted by X"`), so
 * arrival order or pagination depth can never flip a track from `Reposts` to `Uploads`.
 */
export function resolveIntrinsicStreamActivity(
  act: SoundCloudStreamActivity | undefined,
  uploaderId: string | null | undefined,
  followedUserIds: ReadonlySet<string> | null | undefined,
): SoundCloudStreamActivity | undefined {
  if (!act || act.kind === 'upload' || !followedUserIds || !uploaderId) return act;
  if (!followedUserIds.has(uploaderId)) return act;
  const actors = rawReposterActors(act);
  const names = actors.map((a) => a.name);
  return {
    ...act,
    kind: 'upload',
    ...(actors.length > 0 ? { byActors: actors, byList: names } : {}),
  };
}

/**
 * Single canonical pipeline feeding Library Stream, Home "Stream · Following" shelf,
 * Home Following cards, and `/soundcloud`:
 * 1. Merge activities across all loaded pages (`upload` always beats `repost`, keeping
 *    non-self reposters in `byActors`/`byList`), deduping tracks/playlists with freshest metadata.
 * 2. Exclude self-repost activities by user ID (and strip self from reposter lists) before
 *    sort, count, filter, or slice.
 * 3. Sort globally DESC by exact release/publish time for uploads (`displayDate` >
 *    `releaseDate` > `createdAt` > `activity.at`) and exact repost time for reposts
 *    (`activity.at` > release fallback), with stable ID DESC tie-break — identical
 *    regardless of fetch page boundaries.
 * 4. Disjoint filter home: `uploads` = primary activity is `upload`; `reposts` = primary
 *    activity is a non-self `repost`; `all` = union (`all === uploads + reposts`).
 */
export function collectSoundCloudStream(
  pages: SoundCloudStreamFeedResult[],
  hidePreviews = useAddons.getState().hideSoundCloudPreviews,
  options?: CollectSoundCloudStreamOptions,
): {
  tracks: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  trackActivity: Record<string, SoundCloudStreamActivity>;
  playlistActivity: Record<string, SoundCloudStreamActivity>;
} {
  const myUserId = options?.currentUserId ?? null;
  const myUserName = options?.currentUserName ?? null;
  const followedSet =
    options?.followedUserIds != null ? new Set(options.followedUserIds) : null;
  const trackIdx = new Map<string, number>();
  const playlistIdx = new Map<string, number>();
  const trackActivity: Record<string, SoundCloudStreamActivity> = {};
  const playlistActivity: Record<string, SoundCloudStreamActivity> = {};
  const rawTracks: SoundCloudTrack[] = [];
  const rawPlaylists: SoundCloudPlaylist[] = [];

  for (const page of pages) {
    const pageTrackAct = page.trackActivity ?? {};
    const pagePlaylistAct = page.playlistActivity ?? {};
    for (const [id, meta] of Object.entries(pageTrackAct)) {
      if (classifySoundCloudStreamItem(meta, myUserName, myUserId) === 'self-repost') continue;
      const cleaned = sanitizeActivityForUser(meta, myUserName, myUserId);
      trackActivity[id] = mergeSoundCloudStreamActivity(trackActivity[id], cleaned);
    }
    for (const [id, meta] of Object.entries(pagePlaylistAct)) {
      if (classifySoundCloudStreamItem(meta, myUserName, myUserId) === 'self-repost') continue;
      const cleaned = sanitizeActivityForUser(meta, myUserName, myUserId);
      playlistActivity[id] = mergeSoundCloudStreamActivity(playlistActivity[id], cleaned);
    }
    for (const t of page.tracks) {
      const existing = trackIdx.get(t.id);
      if (existing !== undefined) {
        rawTracks[existing] = mergeSoundCloudTrack(rawTracks[existing]!, t);
        continue;
      }
      trackIdx.set(t.id, rawTracks.length);
      rawTracks.push(t);
    }
    for (const pl of page.playlists) {
      const existing = playlistIdx.get(pl.id);
      if (existing !== undefined) {
        rawPlaylists[existing] = mergeSoundCloudPlaylist(rawPlaylists[existing]!, pl);
        continue;
      }
      playlistIdx.set(pl.id, rawPlaylists.length);
      rawPlaylists.push(pl);
    }
  }

  // Drop any item whose only activity was a self-repost (i.e. raw page had self-repost entry
  // that was skipped above and no qualifying upload/other-repost exists).
  const tracksWithoutSelf = rawTracks.filter((t) => {
    const act = trackActivity[t.id];
    if (act) return classifySoundCloudStreamItem(act, myUserName, myUserId) !== 'self-repost';
    // Check if any raw page carried a self-repost for this id
    const hadAnyActivity = pages.some((p) => Boolean(p.trackActivity?.[t.id]));
    return !hadAnyActivity;
  });
  const playlistsWithoutSelf = rawPlaylists.filter((pl) => {
    const act = playlistActivity[pl.id];
    if (act) return classifySoundCloudStreamItem(act, myUserName, myUserId) !== 'self-repost';
    const hadAnyActivity = pages.some((p) => Boolean(p.playlistActivity?.[pl.id]));
    return !hadAnyActivity;
  });

  // Promote any item whose uploader is intrinsically followed BEFORE sort/filter/count
  // so classification never flips as deeper upload pages arrive.
  if (followedSet) {
    for (const t of tracksWithoutSelf) {
      const promoted = resolveIntrinsicStreamActivity(trackActivity[t.id], t.artistId, followedSet);
      if (promoted) trackActivity[t.id] = promoted;
    }
    for (const pl of playlistsWithoutSelf) {
      const promoted = resolveIntrinsicStreamActivity(playlistActivity[pl.id], pl.ownerId, followedSet);
      if (promoted) playlistActivity[pl.id] = promoted;
    }
  }

  // Global canonical sort: exact release time for uploads, exact repost time for reposts,
  // with stable ID DESC tie-break so Uploads and Reposts are exact subsequences of All.
  tracksWithoutSelf.sort((a, b) => {
    const diff =
      streamTrackSortTimeMs(b, trackActivity[b.id]) -
      streamTrackSortTimeMs(a, trackActivity[a.id]);
    return diff !== 0 ? diff : compareSoundCloudIdsDesc(a.id, b.id);
  });
  playlistsWithoutSelf.sort((a, b) => {
    const diff =
      streamPlaylistSortTimeMs(b, playlistActivity[b.id]) -
      streamPlaylistSortTimeMs(a, playlistActivity[a.id]);
    return diff !== 0 ? diff : compareSoundCloudIdsDesc(a.id, b.id);
  });

  const tracks = filterVisibleSoundCloudTracks(tracksWithoutSelf, hidePreviews);
  return { tracks, playlists: playlistsWithoutSelf, trackActivity, playlistActivity };
}

export function soundCloudPlaylistToMusicItem(playlist: SoundCloudPlaylist): MusicItem {
  const count = playlist.trackCount > 0 ? formatSoundCloudTrackCount(playlist.trackCount) : null;
  const kindLabel = playlist.isAlbum ? 'Album' : null;
  return {
    kind: 'soundcloud-playlist',
    id: playlist.id,
    title: playlist.title,
    subtitle: [kindLabel, playlist.owner ?? 'SoundCloud', count].filter(Boolean).join(' · '),
    artists: playlist.owner ? [{ name: playlist.owner, id: playlist.ownerId ? `sc:${playlist.ownerId}` : null }] : [],
    album: null,
    thumbnail: playlist.artworkUrl,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

function isoDateOf(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const match = ISO_DATE_PREFIX.exec(trimmed);
  return match ? match[0] : null;
}

export interface SoundCloudLatestReleaseInfo {
  item: MusicItem;
  playlist: SoundCloudPlaylist | null;
  track: SoundCloudTrack | null;
  recentLabel: 'Recent Single' | 'Recent EP' | 'Recent Album';
}

/**
 * Picks the newest release for a SoundCloud artist profile: either an
 * album/EP/single set or a standalone track, whichever has the later
 * release date (preferring an album/EP on same-day ties).
 */
export function pickSoundCloudLatestRelease(
  tracks: SoundCloudTrack[],
  playlists: SoundCloudPlaylist[],
): SoundCloudLatestReleaseInfo | null {
  const albums = playlists.filter((p) => p.isAlbum);
  const newestAlbum = albums.reduce<SoundCloudPlaylist | null>((best, cur) => {
    if (!best) return cur;
    return (isoDateOf(cur.releaseDate) ?? '') > (isoDateOf(best.releaseDate) ?? '') ? cur : best;
  }, null);
  const newestTrack = tracks.reduce<SoundCloudTrack | null>((best, cur) => {
    if (!best) return cur;
    return (isoDateOf(cur.releaseDate) ?? '') > (isoDateOf(best.releaseDate) ?? '') ? cur : best;
  }, null);

  const albumDate = isoDateOf(newestAlbum?.releaseDate);
  const trackDate = isoDateOf(newestTrack?.releaseDate);

  const pickAlbum =
    newestAlbum !== null &&
    (newestTrack === null ||
      (albumDate !== null && trackDate !== null ? albumDate >= trackDate : albumDate !== null || trackDate === null));

  if (pickAlbum && newestAlbum) {
    const year = albumDate?.slice(0, 4) ?? null;
    const kindLabel =
      newestAlbum.setType === 'ep' ? 'EP' : newestAlbum.setType === 'single' ? 'Single' : 'Album';
    const recentLabel =
      kindLabel === 'EP' ? 'Recent EP' : kindLabel === 'Single' ? 'Recent Single' : 'Recent Album';
    const base = soundCloudPlaylistToMusicItem(newestAlbum);
    return {
      item: { ...base, subtitle: [kindLabel, year].filter(Boolean).join(' • ') },
      playlist: newestAlbum,
      track: null,
      recentLabel,
    };
  }

  if (newestTrack) {
    const year = trackDate?.slice(0, 4) ?? null;
    const base = soundCloudTrackToMusicItem(newestTrack);
    return {
      item: { ...base, subtitle: ['Single', year].filter(Boolean).join(' • ') },
      playlist: null,
      track: newestTrack,
      recentLabel: 'Recent Single',
    };
  }

  return null;
}

export function soundCloudUserToMusicItem(user: SoundCloudUser): MusicItem {
  return {
    kind: 'soundcloud-artist',
    id: user.id,
    title: user.name,
    subtitle: user.followersCount != null ? `${formatCount(user.followersCount)} followers` : 'SoundCloud',
    artists: [],
    album: null,
    thumbnail: user.avatarUrl,
    wide: false,
    durationSec: null,
    explicit: false,
  };
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export async function searchSoundCloud(
  query: string,
  kind: SoundCloudSearchKind = 'all',
  limit = 20,
  offset = 0,
): Promise<SoundCloudSearchResults> {
  const res = await bridge().call('soundcloud.search', { query, kind, limit, offset }, { timeoutMs: 25_000 });
  const tracks = res.tracks.map(applyTrackGuards);
  const albums = res.albums?.filter((p) => !isPlaylistDeletedByGuard(p.id)).map(applyPlaylistSummaryGuards);
  const playlists = res.playlists?.filter((p) => !isPlaylistDeletedByGuard(p.id)).map(applyPlaylistSummaryGuards) ?? [];
  tracks.forEach(rememberSoundCloudTrack);
  albums?.forEach(rememberSoundCloudPlaylist);
  playlists.forEach(rememberSoundCloudPlaylist);
  return { ...res, tracks, ...(albums !== undefined ? { albums } : {}), playlists };
}

export async function fetchSoundCloudSuggestions(query: string, limit = 8): Promise<string[]> {
  return bridge().call('soundcloud.suggestions', { query, limit }, { timeoutMs: 10_000 });
}

export async function fetchSoundCloudStream(
  trackId: string,
  format: SoundCloudStreamFormat = useAddons.getState().soundCloudStreamFormat,
): Promise<SoundCloudStream | null> {
  return bridge().call('soundcloud.stream', { trackId, format }, { timeoutMs: 25_000 });
}

export async function resolveSoundCloudUrl(url: string): Promise<SoundCloudResolved | null> {
  const res = await bridge().call('soundcloud.resolve', { url }, { timeoutMs: 25_000 });
  if (res?.kind === 'track') {
    const track = applyTrackGuards(res.track);
    rememberSoundCloudTrack(track);
    return { kind: 'track', track };
  }
  if (res?.kind === 'playlist') {
    const playlist = applyPlaylistDetailGuards(res.playlist);
    rememberSoundCloudPlaylist(playlist);
    playlist.tracks?.forEach(rememberSoundCloudTrack);
    return { kind: 'playlist', playlist };
  }
  return res;
}

export async function fetchSoundCloudPlaylist(
  playlistId: string,
  limit?: number,
  cursor?: string | null,
): Promise<SoundCloudPlaylist> {
  const res = await bridge().call(
    'soundcloud.playlist',
    limit !== undefined || cursor !== undefined ? { playlistId, limit, cursor } : { playlistId },
    { timeoutMs: 45_000 },
  );
  const guarded = applyPlaylistDetailGuards(res, !cursor);
  rememberSoundCloudPlaylist(guarded);
  guarded.tracks?.forEach(rememberSoundCloudTrack);
  return guarded;
}

export async function fetchSoundCloudUserSummary(userId: string): Promise<{
  user: SoundCloudUser;
  topTracks: SoundCloudTrack[];
}> {
  const res = await bridge().call('soundcloud.userSummary', { userId }, { timeoutMs: 25_000 });
  const topTracks = res.topTracks.map(applyTrackGuards);
  topTracks.forEach(rememberSoundCloudTrack);
  return { ...res, topTracks };
}

export async function fetchSoundCloudUser(userId: string): Promise<{
  user: SoundCloudUser;
  tracks: SoundCloudTrack[];
  topTracks?: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  likes: SoundCloudTrack[];
  likedPlaylists: SoundCloudPlaylist[];
  reposts: SoundCloudTrack[];
  repostedPlaylists: SoundCloudPlaylist[];
}> {
  const res = await bridge().call('soundcloud.user', { userId }, { timeoutMs: 60_000 });
  const guarded = applyUserProfileGuards(res, currentSoundCloudUser().id);
  guarded.tracks.forEach(rememberSoundCloudTrack);
  guarded.topTracks?.forEach(rememberSoundCloudTrack);
  guarded.likes.forEach(rememberSoundCloudTrack);
  guarded.reposts.forEach(rememberSoundCloudTrack);
  guarded.playlists.forEach(rememberSoundCloudPlaylist);
  guarded.likedPlaylists.forEach(rememberSoundCloudPlaylist);
  guarded.repostedPlaylists.forEach(rememberSoundCloudPlaylist);
  return guarded;
}

export async function fetchSoundCloudPlaylists(): Promise<SoundCloudPlaylist[]> {
  const res = await bridge().call('soundcloud.playlists', {}, { timeoutMs: 45_000 });
  const ownedHint = new Set(
    queryClient.getQueryData<SoundCloudLibraryState>(['soundcloud', 'library', 'state'])?.ownedPlaylistIds ?? [],
  );
  const visible = applyPlaylistsGuards(res, ownedHint);
  visible.forEach(rememberSoundCloudPlaylist);
  return visible;
}

export async function fetchSoundCloudSelections(): Promise<SoundCloudSelection[]> {
  const res = await bridge().call('soundcloud.selections', {}, { timeoutMs: 25_000 });
  const deduped = res
    .map((sel) => {
      const seen = new Set<string>();
      const playlists = sel.playlists
        .filter((pl) => {
          if (!pl.id || seen.has(pl.id) || isPlaylistDeletedByGuard(pl.id)) return false;
          seen.add(pl.id);
          return true;
        })
        .map(applyPlaylistSummaryGuards);
      playlists.forEach(rememberSoundCloudPlaylist);
      return { ...sel, playlists };
    })
    .filter((sel) => sel.playlists.length > 0);
  return deduped;
}

export async function fetchSoundCloudLibraryState(refresh = false): Promise<SoundCloudLibraryState> {
  const res = await bridge().call('soundcloud.libraryState', { refresh }, { timeoutMs: 25_000 });
  return applyLibraryStateGuards(res);
}

export async function fetchSoundCloudCharts(
  kind: 'top' | 'trending' = 'top',
  genre = 'soundcloud:genres:all-music',
  limit = 30,
  offset = 0,
): Promise<SoundCloudChartsResult> {
  const res = await bridge().call('soundcloud.charts', { kind, genre, limit, offset }, { timeoutMs: 25_000 });
  const tracks = res.tracks.map(applyTrackGuards);
  tracks.forEach(rememberSoundCloudTrack);
  return { ...res, tracks };
}

export async function fetchSoundCloudStreamFeed(
  limit = 35,
  cursor?: string | null,
): Promise<SoundCloudStreamFeedResult> {
  const res = await bridge().call(
    'soundcloud.streamFeed',
    cursor !== undefined ? { limit, cursor } : { limit },
    { timeoutMs: 25_000 },
  );
  const guarded = applyStreamFeedGuards(res, !cursor, currentSoundCloudUser());
  guarded.tracks.forEach(rememberSoundCloudTrack);
  guarded.playlists.forEach(rememberSoundCloudPlaylist);
  return guarded;
}

export async function fetchSoundCloudHistory(limit = 50): Promise<SoundCloudTrack[]> {
  const tracks = (await bridge().call('soundcloud.history', { limit }, { timeoutMs: 25_000 })).map(applyTrackGuards);
  tracks.forEach(rememberSoundCloudTrack);
  return tracks;
}

export async function recordSoundCloudPlay(trackId: string, contextUrn?: string | null): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.recordPlay', { trackId, contextUrn }, { timeoutMs: SOUNDCLOUD_TELEMETRY_TIMEOUT_MS });
}

export async function fetchSoundCloudReposts(
  limit?: number,
  cursor?: string | null,
): Promise<SoundCloudStreamFeedResult> {
  const res = await bridge().call(
    'soundcloud.reposts',
    limit !== undefined || cursor !== undefined ? { limit, cursor } : {},
    { timeoutMs: 45_000 },
  );
  const guarded = applyRepostsGuards(res, !cursor);
  guarded.tracks.forEach(rememberSoundCloudTrack);
  guarded.playlists.forEach(rememberSoundCloudPlaylist);
  return guarded;
}

export async function fetchSoundCloudFollowing(): Promise<SoundCloudUser[]> {
  return bridge().call('soundcloud.following', {}, { timeoutMs: 45_000 });
}

export async function fetchSoundCloudFollowers(
  userId: string,
  limit = 30,
  cursor?: string | null,
): Promise<SoundCloudUsersPage> {
  return bridge().call('soundcloud.followers', { userId, limit, cursor }, { timeoutMs: 25_000 });
}

export async function fetchSoundCloudUserFollowings(
  userId: string,
  limit = 30,
  cursor?: string | null,
): Promise<SoundCloudUsersPage> {
  return bridge().call('soundcloud.userFollowings', { userId, limit, cursor }, { timeoutMs: 25_000 });
}

export async function fetchSoundCloudRelated(trackId: string, limit = 25): Promise<SoundCloudTrack[]> {
  const tracks = (await bridge().call('soundcloud.related', { trackId, limit }, { timeoutMs: 20_000 })).map(applyTrackGuards);
  tracks.forEach(rememberSoundCloudTrack);
  return tracks;
}

export async function fetchSoundCloudRelatedArtists(userId: string, limit = 16): Promise<SoundCloudUser[]> {
  return bridge().call('soundcloud.relatedArtists', { userId, limit }, { timeoutMs: 20_000 });
}

export async function fetchSoundCloudTrackDetails(trackId: string): Promise<SoundCloudTrack> {
  const track = applyTrackGuards(await bridge().call('soundcloud.trackDetails', { trackId }, { timeoutMs: 20_000 }));
  rememberSoundCloudTrack(track);
  return track;
}

export async function fetchSoundCloudWaveform(trackId: string, waveformUrl?: string | null): Promise<number[]> {
  return bridge().call('soundcloud.waveform', { trackId, waveformUrl }, { timeoutMs: 20_000 });
}

export async function fetchSoundCloudComments(
  trackId: string,
  limit = 60,
  cursor?: string | null,
): Promise<SoundCloudCommentsResult> {
  return bridge().call('soundcloud.comments', { trackId, limit, cursor }, { timeoutMs: 20_000 });
}

export async function postSoundCloudComment(
  trackId: string,
  body: string,
  timestampMs?: number | null,
): Promise<SoundCloudComment> {
  return bridge().call('soundcloud.postComment', { trackId, body, timestampMs }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function setSoundCloudTrackLike(trackId: string, liked: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setTrackLike', { trackId, liked }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function setSoundCloudTrackRepost(trackId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setTrackRepost', { trackId, reposted }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function setSoundCloudPlaylistLike(playlistId: string, liked: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistLike', { playlistId, liked }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function setSoundCloudPlaylistRepost(playlistId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistRepost', { playlistId, reposted }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function setSoundCloudFollow(userId: string, following: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setFollow', { userId, following }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}

export async function createSoundCloudPlaylist(
  title: string,
  sharing: 'public' | 'private' = 'public',
  trackIds: string[] = [],
): Promise<SoundCloudPlaylist> {
  const res = await bridge().call('soundcloud.createPlaylist', { title, sharing, trackIds }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
  rememberSoundCloudPlaylist(res);
  res.tracks?.forEach(rememberSoundCloudTrack);
  return res;
}

export async function updateSoundCloudPlaylistTracks(
  playlistId: string,
  opts: { trackIds?: string[]; addTrackIds?: string[]; removeTrackId?: string },
): Promise<SoundCloudPlaylist> {
  // Pre-flight GET (up to 20 s) + serialized PUT (up to 45 s bridge budget) = 65 s worst case.
  const res = await bridge().call(
    'soundcloud.updatePlaylistTracks',
    { playlistId, ...opts },
    { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS + 25_000 },
  );
  rememberSoundCloudPlaylist(res);
  res.tracks?.forEach(rememberSoundCloudTrack);
  return res;
}

export async function renameSoundCloudPlaylist(
  playlistId: string,
  title: string,
  description?: string,
  sharing?: 'public' | 'private',
): Promise<SoundCloudPlaylist> {
  const res = await bridge().call('soundcloud.renamePlaylist', { playlistId, title, description, sharing }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
  rememberSoundCloudPlaylist(res);
  return res;
}

export async function deleteSoundCloudPlaylist(playlistId: string): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.deletePlaylist', { playlistId }, { timeoutMs: SOUNDCLOUD_WRITE_TIMEOUT_MS });
}
