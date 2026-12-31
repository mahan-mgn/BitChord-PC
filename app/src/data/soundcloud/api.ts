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

export function streamPlaylistActivityTimeMs(
  playlist: { releaseDate?: string | null },
  activity: SoundCloudStreamActivity | undefined,
): number {
  return parseTimeMs(activity?.at) ?? parseTimeMs(playlist.releaseDate) ?? 0;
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
    setType: next.setType ?? prev.setType,
    description: next.description ?? prev.description,
  };
}

export function mergeSoundCloudStreamActivity(
  prev: SoundCloudStreamActivity | undefined,
  next: SoundCloudStreamActivity,
): SoundCloudStreamActivity {
  const mergeActors = (a: SoundCloudStreamActivity | undefined, b: SoundCloudStreamActivity) => {
    const actors: SoundCloudStreamReposter[] = [];
    const names: string[] = [];
    for (const candidate of [...rawReposterActors(a), ...rawReposterActors(b)]) {
      const name = candidate.name.trim();
      if (!name) continue;
      const id = candidate.id?.trim() || null;
      const exists = actors.some((existing) =>
        id && existing.id ? existing.id === id : existing.name.toLowerCase() === name.toLowerCase(),
      );
      if (!exists) actors.push({ id, name });
      if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) names.push(name);
    }
    return actors.length > 0 ? { byList: names, byActors: actors } : {};
  };
  if (!prev) {
    const extra = mergeActors(undefined, next);
    return { ...next, ...extra };
  }
  const extra = mergeActors(prev, next);
  if (next.kind === 'upload' && prev.kind === 'repost') {
    return { ...next, ...extra };
  }
  if (prev.kind === 'upload') {
    return { ...prev, ...extra };
  }
  const prevAt = parseTimeMs(prev.at) ?? 0;
  const nextAt = parseTimeMs(next.at) ?? 0;
  const winner = nextAt > prevAt ? next : prev;
  return { ...winner, ...extra };
}

/**
 * Collect, deduplicate (merging freshest metadata in place), merge activity metadata,
 * filter previews, and preserve stable activity-time page order across SoundCloud Stream
 * pages so `Load more` never scrambles earlier rows or jumps scroll position.
 */
export function collectSoundCloudStream(
  pages: SoundCloudStreamFeedResult[],
  hidePreviews = useAddons.getState().hideSoundCloudPreviews,
): {
  tracks: SoundCloudTrack[];
  playlists: SoundCloudPlaylist[];
  trackActivity: Record<string, SoundCloudStreamActivity>;
  playlistActivity: Record<string, SoundCloudStreamActivity>;
} {
  const trackIdx = new Map<string, number>();
  const playlistIdx = new Map<string, number>();
  const trackActivity: Record<string, SoundCloudStreamActivity> = {};
  const playlistActivity: Record<string, SoundCloudStreamActivity> = {};
  const rawTracks: SoundCloudTrack[] = [];
  const playlists: SoundCloudPlaylist[] = [];

  for (const page of pages) {
    const pageTrackAct = page.trackActivity ?? {};
    const pagePlaylistAct = page.playlistActivity ?? {};
    for (const [id, meta] of Object.entries(pageTrackAct)) {
      trackActivity[id] = mergeSoundCloudStreamActivity(trackActivity[id], meta);
    }
    for (const [id, meta] of Object.entries(pagePlaylistAct)) {
      playlistActivity[id] = mergeSoundCloudStreamActivity(playlistActivity[id], meta);
    }
    const newPageTracks: SoundCloudTrack[] = [];
    for (const t of page.tracks) {
      const existing = trackIdx.get(t.id);
      if (existing !== undefined) {
        rawTracks[existing] = mergeSoundCloudTrack(rawTracks[existing]!, t);
        continue;
      }
      trackIdx.set(t.id, rawTracks.length + newPageTracks.length);
      newPageTracks.push(t);
    }
    // Sort only the newly appended page slice by activity time so prior pages stay pinned in place.
    newPageTracks.sort(
      (a, b) =>
        streamTrackActivityTimeMs(b, pageTrackAct[b.id] ?? trackActivity[b.id]) -
        streamTrackActivityTimeMs(a, pageTrackAct[a.id] ?? trackActivity[a.id]),
    );
    for (let i = 0; i < newPageTracks.length; i++) {
      trackIdx.set(newPageTracks[i]!.id, rawTracks.length + i);
    }
    rawTracks.push(...newPageTracks);

    const newPagePlaylists: SoundCloudPlaylist[] = [];
    for (const pl of page.playlists) {
      const existing = playlistIdx.get(pl.id);
      if (existing !== undefined) {
        playlists[existing] = mergeSoundCloudPlaylist(playlists[existing]!, pl);
        continue;
      }
      playlistIdx.set(pl.id, playlists.length + newPagePlaylists.length);
      newPagePlaylists.push(pl);
    }
    newPagePlaylists.sort(
      (a, b) =>
        streamPlaylistActivityTimeMs(b, pagePlaylistAct[b.id] ?? playlistActivity[b.id]) -
        streamPlaylistActivityTimeMs(a, pagePlaylistAct[a.id] ?? playlistActivity[a.id]),
    );
    for (let i = 0; i < newPagePlaylists.length; i++) {
      playlistIdx.set(newPagePlaylists[i]!.id, playlists.length + i);
    }
    playlists.push(...newPagePlaylists);
  }

  const tracks = filterVisibleSoundCloudTracks(rawTracks, hidePreviews);
  return { tracks, playlists, trackActivity, playlistActivity };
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
  return bridge().call('soundcloud.recordPlay', { trackId, contextUrn }, { timeoutMs: 15_000 });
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
  return bridge().call('soundcloud.postComment', { trackId, body, timestampMs }, { timeoutMs: 20_000 });
}

export async function setSoundCloudTrackLike(trackId: string, liked: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setTrackLike', { trackId, liked }, { timeoutMs: 30_000 });
}

export async function setSoundCloudTrackRepost(trackId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setTrackRepost', { trackId, reposted }, { timeoutMs: 30_000 });
}

export async function setSoundCloudPlaylistLike(playlistId: string, liked: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistLike', { playlistId, liked }, { timeoutMs: 30_000 });
}

export async function setSoundCloudPlaylistRepost(playlistId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistRepost', { playlistId, reposted }, { timeoutMs: 30_000 });
}

export async function setSoundCloudFollow(userId: string, following: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setFollow', { userId, following }, { timeoutMs: 30_000 });
}

export async function createSoundCloudPlaylist(
  title: string,
  sharing: 'public' | 'private' = 'public',
  trackIds: string[] = [],
): Promise<SoundCloudPlaylist> {
  const res = await bridge().call('soundcloud.createPlaylist', { title, sharing, trackIds }, { timeoutMs: 25_000 });
  rememberSoundCloudPlaylist(res);
  res.tracks?.forEach(rememberSoundCloudTrack);
  return res;
}

export async function updateSoundCloudPlaylistTracks(
  playlistId: string,
  opts: { trackIds?: string[]; addTrackIds?: string[]; removeTrackId?: string },
): Promise<SoundCloudPlaylist> {
  const res = await bridge().call('soundcloud.updatePlaylistTracks', { playlistId, ...opts }, { timeoutMs: 30_000 });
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
  const res = await bridge().call('soundcloud.renamePlaylist', { playlistId, title, description, sharing }, { timeoutMs: 20_000 });
  rememberSoundCloudPlaylist(res);
  return res;
}

export async function deleteSoundCloudPlaylist(playlistId: string): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.deletePlaylist', { playlistId }, { timeoutMs: 20_000 });
}
