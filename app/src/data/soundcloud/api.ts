import type {
  DetectedExtension,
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
import { useAddons } from '@/addons/store';
import type { MusicItem, Track } from '@/data/music/types';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudSupported } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';

export const SOUNDCLOUD_CONFIG_ID = 'soundcloud';
const SC_PREFIX = `src:${SOUNDCLOUD_CONFIG_ID}::`;

export const soundCloudTrackKey = (trackId: string) => `${SC_PREFIX}${trackId}`;
export const isSoundCloudKey = (key: string) => key.startsWith(SC_PREFIX);
export const soundCloudTrackIdOf = (key: string) => (isSoundCloudKey(key) ? key.slice(SC_PREFIX.length) : null);

/** Cached per-track SoundCloud metadata for context menus (permalink sharing, artist page navigation, duration, Song Info). */
const trackMetaCache = new Map<string, SoundCloudTrack>();

/** Cached per-playlist/album SoundCloud metadata for instant optimistic library/repost/profile updates. */
const playlistMetaCache = new Map<string, SoundCloudPlaylist>();

export function rememberSoundCloudTrack(track: SoundCloudTrack): void {
  if (trackMetaCache.size > 10_000) trackMetaCache.clear();
  trackMetaCache.set(soundCloudTrackKey(track.id), track);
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

export function soundCloudTrackToTrack(track: SoundCloudTrack, index: number | null = null): Track {
  rememberSoundCloudTrack(track);
  const albumTitle = track.publisherMetadata?.albumTitle?.trim() || null;
  return {
    videoId: soundCloudTrackKey(track.id),
    title: track.title,
    artists: [{ name: track.artist, id: track.artistId ? `sc:${track.artistId}` : null }],
    album: albumTitle ? { name: albumTitle, id: null } : null,
    durationSec: track.durationSec,
    explicit: false,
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
    explicit: false,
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

export function soundCloudPlaylistToMusicItem(playlist: SoundCloudPlaylist): MusicItem {
  const count = playlist.trackCount > 0 ? `${playlist.trackCount} tracks` : null;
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
  res.tracks.forEach(rememberSoundCloudTrack);
  res.albums?.forEach(rememberSoundCloudPlaylist);
  res.playlists?.forEach(rememberSoundCloudPlaylist);
  return res;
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
  if (res?.kind === 'track') rememberSoundCloudTrack(res.track);
  if (res?.kind === 'playlist') {
    rememberSoundCloudPlaylist(res.playlist);
    res.playlist.tracks?.forEach(rememberSoundCloudTrack);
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
  rememberSoundCloudPlaylist(res);
  res.tracks?.forEach(rememberSoundCloudTrack);
  return res;
}

export async function fetchSoundCloudUserSummary(userId: string): Promise<{
  user: SoundCloudUser;
  topTracks: SoundCloudTrack[];
}> {
  const res = await bridge().call('soundcloud.userSummary', { userId }, { timeoutMs: 25_000 });
  res.topTracks.forEach(rememberSoundCloudTrack);
  return res;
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
  res.tracks.forEach(rememberSoundCloudTrack);
  res.topTracks?.forEach(rememberSoundCloudTrack);
  res.likes.forEach(rememberSoundCloudTrack);
  res.reposts.forEach(rememberSoundCloudTrack);
  res.playlists.forEach(rememberSoundCloudPlaylist);
  res.likedPlaylists.forEach(rememberSoundCloudPlaylist);
  res.repostedPlaylists.forEach(rememberSoundCloudPlaylist);
  return res;
}

export async function fetchSoundCloudPlaylists(): Promise<SoundCloudPlaylist[]> {
  const res = await bridge().call('soundcloud.playlists', {}, { timeoutMs: 45_000 });
  res.forEach(rememberSoundCloudPlaylist);
  return res;
}

export async function fetchSoundCloudSelections(): Promise<SoundCloudSelection[]> {
  const res = await bridge().call('soundcloud.selections', {}, { timeoutMs: 25_000 });
  const deduped = res
    .map((sel) => {
      const seen = new Set<string>();
      const playlists = sel.playlists.filter((pl) => {
        if (!pl.id || seen.has(pl.id)) return false;
        seen.add(pl.id);
        return true;
      });
      playlists.forEach(rememberSoundCloudPlaylist);
      return { ...sel, playlists };
    })
    .filter((sel) => sel.playlists.length > 0);
  return deduped;
}

export async function fetchSoundCloudLibraryState(refresh = false): Promise<SoundCloudLibraryState> {
  return bridge().call('soundcloud.libraryState', { refresh }, { timeoutMs: 25_000 });
}

export async function fetchSoundCloudCharts(
  kind: 'top' | 'trending' = 'top',
  genre = 'soundcloud:genres:all-music',
  limit = 30,
  offset = 0,
): Promise<SoundCloudChartsResult> {
  const res = await bridge().call('soundcloud.charts', { kind, genre, limit, offset }, { timeoutMs: 25_000 });
  res.tracks.forEach(rememberSoundCloudTrack);
  return res;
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
  res.tracks.forEach(rememberSoundCloudTrack);
  res.playlists.forEach(rememberSoundCloudPlaylist);
  return res;
}

export async function fetchSoundCloudHistory(limit = 50): Promise<SoundCloudTrack[]> {
  const tracks = await bridge().call('soundcloud.history', { limit }, { timeoutMs: 25_000 });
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
  res.tracks.forEach(rememberSoundCloudTrack);
  res.playlists.forEach(rememberSoundCloudPlaylist);
  return res;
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
  const tracks = await bridge().call('soundcloud.related', { trackId, limit }, { timeoutMs: 20_000 });
  tracks.forEach(rememberSoundCloudTrack);
  return tracks;
}

export async function fetchSoundCloudRelatedArtists(userId: string, limit = 16): Promise<SoundCloudUser[]> {
  return bridge().call('soundcloud.relatedArtists', { userId, limit }, { timeoutMs: 20_000 });
}

export async function fetchSoundCloudTrackDetails(trackId: string): Promise<SoundCloudTrack> {
  const track = await bridge().call('soundcloud.trackDetails', { trackId }, { timeoutMs: 20_000 });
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
  return bridge().call('soundcloud.setTrackLike', { trackId, liked }, { timeoutMs: 15_000 });
}

export async function setSoundCloudTrackRepost(trackId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setTrackRepost', { trackId, reposted }, { timeoutMs: 15_000 });
}

export async function setSoundCloudPlaylistLike(playlistId: string, liked: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistLike', { playlistId, liked }, { timeoutMs: 15_000 });
}

export async function setSoundCloudPlaylistRepost(playlistId: string, reposted: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setPlaylistRepost', { playlistId, reposted }, { timeoutMs: 15_000 });
}

export async function setSoundCloudFollow(userId: string, following: boolean): Promise<{ ok: boolean }> {
  return bridge().call('soundcloud.setFollow', { userId, following }, { timeoutMs: 15_000 });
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
