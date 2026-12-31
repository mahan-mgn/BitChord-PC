import type {
  SoundCloudAuthState,
  SoundCloudChartsResult,
  SoundCloudCommentsResult,
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudSearchKind,
  SoundCloudSearchResults,
  SoundCloudSelection,
  SoundCloudStreamFeedResult,
  SoundCloudTrack,
  SoundCloudUser,
  SoundCloudUsersPage,
} from '@bitchord/shared/bridge';
import { queryOptions, useInfiniteQuery, useMutation, useQuery, type InfiniteData } from '@tanstack/react-query';
import { useMemo, useEffect } from 'react';
import { useSoundCloudAuth, useSoundCloudAvailable, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
import { mergeSoundCloudHistory, useSoundCloudLocalHistory } from './localHistory';
import {
  isTimeoutOrUnknownOutcomeError,
  runSoundCloudWriteWithVerification,
} from './verification';
import { queryClient } from '@/lib/queryClient';
import {
  createSoundCloudPlaylist,
  deleteSoundCloudPlaylist,
  fetchSoundCloudCharts,
  fetchSoundCloudComments,
  fetchSoundCloudFollowers,
  fetchSoundCloudFollowing,
  fetchSoundCloudHistory,
  fetchSoundCloudLibraryState,
  fetchSoundCloudPlaylist,
  fetchSoundCloudPlaylists,
  fetchSoundCloudRelated,
  fetchSoundCloudRelatedArtists,
  fetchSoundCloudReposts,
  fetchSoundCloudSelections,
  fetchSoundCloudStreamFeed,
  fetchSoundCloudSuggestions,
  fetchSoundCloudTrackDetails,
  fetchSoundCloudUser,
  fetchSoundCloudUserSummary,
  fetchSoundCloudUserFollowings,
  fetchSoundCloudWaveform,
  forgetSoundCloudPlaylistMeta,
  getSoundCloudPlaylistMeta,
  getSoundCloudTrackMeta,
  isSoundCloudUrl,
  postSoundCloudComment,
  rememberSoundCloudPlaylist,
  rememberSoundCloudTrack,
  renameSoundCloudPlaylist,
  resolveSoundCloudUrl,
  searchSoundCloud,
  setSoundCloudFollow,
  setSoundCloudPlaylistLike,
  setSoundCloudPlaylistRepost,
  setSoundCloudTrackLike,
  setSoundCloudTrackRepost,
  soundCloudTrackKey,
  updateSoundCloudPlaylistTracks,
} from './api';
import {
  applySelfRepostToStreamItem,
  beginFollowGuard,
  beginPlaylistLikeGuard,
  beginPlaylistMetaGuard,
  beginPlaylistRepostGuard,
  beginTrackLikeGuard,
  beginTrackRepostGuard,
  confirmDeletedPlaylistGuard,
  confirmFollowGuard,
  confirmPlaylistLikeGuard,
  confirmPlaylistMetaGuard,
  confirmPlaylistRepostGuard,
  confirmPlaylistTracksGuard,
  confirmTrackLikeGuard,
  confirmTrackRepostGuard,
  createTempSoundCloudPlaylistId,
  isTempSoundCloudPlaylistId,
  markDeletedPlaylistGuard,
  nextSoundCloudMutationSeq,
  reconcileTempPlaylist,
  registerPendingTempPlaylist,
  releaseDeletedPlaylistGuard,
  releaseFollowGuard,
  releasePendingTempPlaylist,
  releasePlaylistLikeGuard,
  releasePlaylistMetaGuard,
  releasePlaylistRepostGuard,
  releasePlaylistTracksGuard,
  releaseTrackLikeGuard,
  releaseTrackRepostGuard,
  updatePlaylistTracksGuard,
} from './mutationGuards';

export {
  createTempSoundCloudPlaylistId,
  getPlaylistTracksGuard,
  isTempSoundCloudPlaylistId,
  isTrackGuardedInPlaylist,
  resolveTempSoundCloudPlaylistId,
  useResolvedTempSoundCloudPlaylistId,
  useTempSoundCloudPlaylistFailed,
} from './mutationGuards';

const EMPTY_LIBRARY_STATE: SoundCloudLibraryState = {
  likedTrackIds: [],
  repostedTrackIds: [],
  likedPlaylistIds: [],
  repostedPlaylistIds: [],
  followingIds: [],
  ownedPlaylistIds: [],
};

export const soundCloudKeys = {
  search: (query: string, kind: SoundCloudSearchKind = 'all', offset = 0) =>
    ['soundcloud', 'search', query, kind, offset] as const,
  suggestions: (query: string) => ['soundcloud', 'suggestions', query] as const,
  resolve: (url: string) => ['soundcloud', 'resolve', url] as const,
  playlist: (id: string) => ['soundcloud', 'playlist', id] as const,
  userSummary: (id: string) => ['soundcloud', 'userSummary', id] as const,
  user: (id: string) => ['soundcloud', 'user', id] as const,
  playlists: ['soundcloud', 'library', 'playlists'] as const,
  libraryState: ['soundcloud', 'library', 'state'] as const,
  selections: ['soundcloud', 'selections'] as const,
  charts: (kind: 'top' | 'trending', genre: string, limit = 30) =>
    ['soundcloud', 'charts', kind, genre, limit] as const,
  chartsInfinite: (kind: 'top' | 'trending', genre: string, limit = 50) =>
    ['soundcloud', 'charts', 'infinite', kind, genre, limit] as const,
  genreArtwork: (kind: 'top' | 'trending', genre: string) =>
    ['soundcloud', 'genreArtwork', kind, genre] as const,
  streamFeed: ['soundcloud', 'library', 'streamFeed'] as const,
  streamFeedInfinite: (limit = 35) => ['soundcloud', 'library', 'streamFeed', 'infinite', limit] as const,
  likedTracksInfinite: (limit = 50) => ['soundcloud', 'library', 'likedTracks', 'infinite', limit] as const,
  history: ['soundcloud', 'library', 'history'] as const,
  reposts: ['soundcloud', 'library', 'reposts'] as const,
  repostsInfinite: (limit = 35) => ['soundcloud', 'library', 'reposts', 'infinite', limit] as const,
  following: ['soundcloud', 'library', 'following'] as const,
  followers: (userId: string) => ['soundcloud', 'followers', userId] as const,
  userFollowings: (userId: string) => ['soundcloud', 'userFollowings', userId] as const,
  userFollowingsInfinite: (userId: string, limit = 30) =>
    ['soundcloud', 'userFollowings', 'infinite', userId, limit] as const,
  related: (trackId: string) => ['soundcloud', 'related', trackId] as const,
  relatedArtists: (userId: string) => ['soundcloud', 'relatedArtists', userId] as const,
  trackDetails: (trackId: string) => ['soundcloud', 'track', trackId] as const,
  waveform: (trackId: string) => ['soundcloud', 'waveform', trackId] as const,
  comments: (trackId: string, limit = 60) => ['soundcloud', 'comments', trackId, limit] as const,
};

export function soundCloudPlaylistQuery(id: string) {
  return queryOptions({
    queryKey: soundCloudKeys.playlist(id),
    queryFn: () => fetchSoundCloudPlaylist(id),
    staleTime: 5 * 60_000,
    enabled: Boolean(id) && !isTempSoundCloudPlaylistId(id),
    retry: (count, error) => {
      if (error instanceof Error && /SoundCloud API HTTP 40[04]\b/i.test(error.message)) return false;
      return count < 2;
    },
  });
}

export function soundCloudUserQuery(id: string) {
  return queryOptions({
    queryKey: soundCloudKeys.user(id),
    queryFn: () => fetchSoundCloudUser(id),
    staleTime: 5 * 60_000,
    enabled: Boolean(id),
  });
}

export function useSoundCloudSearch(query: string, kind: SoundCloudSearchKind = 'all', limit = 25, offset = 0) {
  const available = useSoundCloudAvailable();
  const isUrl = isSoundCloudUrl(query);
  return useQuery({
    queryKey: isUrl ? soundCloudKeys.resolve(query) : soundCloudKeys.search(query, kind, offset),
    queryFn: async () => {
      if (isUrl) {
        const resolved = await resolveSoundCloudUrl(query);
        if (!resolved) return { tracks: [], albums: [], playlists: [], users: [] };
        if (resolved.kind === 'track') return { tracks: [resolved.track], albums: [], playlists: [], users: [] };
        if (resolved.kind === 'playlist') {
          return {
            tracks: resolved.playlist.tracks ?? [],
            albums: resolved.playlist.isAlbum ? [resolved.playlist] : [],
            playlists: resolved.playlist.isAlbum ? [] : [resolved.playlist],
            users: [],
          };
        }
        return { tracks: [], albums: [], playlists: [], users: [resolved.user] };
      }
      return searchSoundCloud(query, kind, limit, offset);
    },
    enabled: available && Boolean(query.trim()),
    staleTime: 5 * 60_000,
  });
}

export function useSoundCloudSuggestions(query: string, enabled = true) {
  const available = useSoundCloudAvailable();
  const trimmed = query.trim();
  return useQuery({
    queryKey: soundCloudKeys.suggestions(trimmed),
    queryFn: () => fetchSoundCloudSuggestions(trimmed, 8),
    enabled: available && enabled && trimmed.length > 0 && !isSoundCloudUrl(trimmed),
    staleTime: 60_000,
  });
}

export function useSoundCloudPlaylist(id: string) {
  const available = useSoundCloudAvailable();
  return useQuery({
    ...soundCloudPlaylistQuery(id),
    enabled: available && Boolean(id) && !isTempSoundCloudPlaylistId(id),
  });
}

export function useSoundCloudUserSummary(id: string) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.userSummary(id),
    queryFn: () => fetchSoundCloudUserSummary(id),
    staleTime: 5 * 60_000,
    enabled: available && Boolean(id),
  });
}

export function useSoundCloudUser(id: string) {
  const available = useSoundCloudAvailable();
  return useQuery({
    ...soundCloudUserQuery(id),
    enabled: available && Boolean(id),
  });
}

export function useSoundCloudPlaylists(enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useQuery({
    queryKey: soundCloudKeys.playlists,
    queryFn: fetchSoundCloudPlaylists,
    enabled: signedIn && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSoundCloudLibraryState() {
  const signedIn = useSoundCloudSignedIn();
  return useQuery({
    queryKey: soundCloudKeys.libraryState,
    queryFn: () => fetchSoundCloudLibraryState(false),
    enabled: signedIn,
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudSelections(enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.selections,
    queryFn: fetchSoundCloudSelections,
    enabled: available && enabled,
    staleTime: 10 * 60_000,
  });
}

export function useSoundCloudCharts(kind: 'top' | 'trending', genre: string, limit = 30, enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.charts(kind, genre, limit),
    queryFn: () => fetchSoundCloudCharts(kind, genre, limit, 0),
    enabled: available && enabled,
    staleTime: 10 * 60_000,
  });
}

export function useInfiniteSoundCloudCharts(
  kind: 'top' | 'trending',
  genre: string,
  limit = 50,
  enabled = true,
) {
  const available = useSoundCloudAvailable();
  return useInfiniteQuery({
    queryKey: soundCloudKeys.chartsInfinite(kind, genre, limit),
    queryFn: ({ pageParam }) => fetchSoundCloudCharts(kind, genre, limit, pageParam),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    enabled: available && enabled,
    staleTime: 10 * 60_000,
  });
}

// Bound concurrent genre-artwork chart lookups so browsing the category grid stays snappy without bursting SoundCloud.
const MAX_CONCURRENT_ARTWORK = 6;
let activeArtworkRequests = 0;
const artworkWaiters: Array<() => void> = [];

async function withArtworkLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeArtworkRequests >= MAX_CONCURRENT_ARTWORK) {
    await new Promise<void>((resolve) => artworkWaiters.push(resolve));
  }
  activeArtworkRequests += 1;
  try {
    return await fn();
  } finally {
    activeArtworkRequests -= 1;
    const next = artworkWaiters.shift();
    if (next) next();
  }
}

function findCachedSoundCloudChartArtwork(kind: 'top' | 'trending', genre: string): string | null {
  const cachedCharts = queryClient.getQueriesData<{ tracks: Array<{ artworkUrl: string | null }> }>({
    queryKey: ['soundcloud', 'charts', kind, genre],
  });
  for (const [, data] of cachedCharts) {
    const art = data?.tracks?.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
    if (art) return art;
  }
  const cachedInfinite = queryClient.getQueriesData<{ pages: Array<{ tracks: Array<{ artworkUrl: string | null }> }> }>({
    queryKey: ['soundcloud', 'charts', 'infinite', kind, genre],
  });
  for (const [, data] of cachedInfinite) {
    for (const page of data?.pages ?? []) {
      const art = page.tracks?.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
      if (art) return art;
    }
  }
  return null;
}

export function soundCloudGenreArtworkQuery(kind: 'top' | 'trending', genre: string) {
  return queryOptions({
    queryKey: soundCloudKeys.genreArtwork(kind, genre),
    queryFn: async () => {
      const cached = findCachedSoundCloudChartArtwork(kind, genre);
      if (cached) return cached;
      return withArtworkLimit(async () => {
        const res = await fetchSoundCloudCharts(kind, genre, 5, 0);
        return res.tracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl ?? null;
      });
    },
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}

export function useSoundCloudStreamFeed(enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useQuery({
    queryKey: soundCloudKeys.streamFeed,
    queryFn: () => fetchSoundCloudStreamFeed(35),
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useInfiniteSoundCloudStreamFeed(limit = 35, enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useInfiniteQuery({
    queryKey: soundCloudKeys.streamFeedInfinite(limit),
    queryFn: ({ pageParam }) => fetchSoundCloudStreamFeed(limit, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage, _allPages, lastPageParam, allPageParams) => {
      const next = lastPage.nextHref ?? undefined;
      if (!next) return undefined;
      if (next === lastPageParam || allPageParams.includes(next)) return undefined;
      return next;
    },
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useInfiniteSoundCloudLikedTracks(limit = 50, enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useInfiniteQuery({
    queryKey: soundCloudKeys.likedTracksInfinite(limit),
    queryFn: ({ pageParam }) => fetchSoundCloudPlaylist('likes', limit, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextHref ?? undefined,
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudHistory(enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  const scAuth = useSoundCloudAuth();
  const userId = scAuth.state === 'ready' ? scAuth.auth.user?.id ?? null : null;
  const localTracks = useSoundCloudLocalHistory((s) => (userId ? s.byUser[userId] : undefined));
  const query = useQuery({
    queryKey: soundCloudKeys.history,
    queryFn: () => fetchSoundCloudHistory(50),
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
  useEffect(() => {
    if (userId && query.data && query.data.length > 0) {
      useSoundCloudLocalHistory.getState().reconcileWithServer(userId, query.data);
    }
  }, [userId, query.data]);
  const data = useMemo(() => {
    if (!query.data && (!localTracks || localTracks.length === 0)) return undefined;
    return mergeSoundCloudHistory(localTracks, query.data, 50);
  }, [localTracks, query.data]);
  return { ...query, data };
}

export function useSoundCloudReposts(enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useQuery({
    queryKey: soundCloudKeys.reposts,
    queryFn: () => fetchSoundCloudReposts(),
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useInfiniteSoundCloudReposts(limit = 35, enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useInfiniteQuery({
    queryKey: soundCloudKeys.repostsInfinite(limit),
    queryFn: ({ pageParam }) => fetchSoundCloudReposts(limit, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextHref ?? undefined,
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudFollowing(enabled = true) {
  const signedIn = useSoundCloudSignedIn();
  return useQuery({
    queryKey: soundCloudKeys.following,
    queryFn: fetchSoundCloudFollowing,
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
}

export function useInfiniteSoundCloudUserFollowings(userId: string | null, limit = 30, enabled = true) {
  const available = useSoundCloudAvailable();
  return useInfiniteQuery({
    queryKey: soundCloudKeys.userFollowingsInfinite(userId ?? '', limit),
    queryFn: ({ pageParam }) => fetchSoundCloudUserFollowings(userId!, limit, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextHref ?? undefined,
    enabled: available && enabled && Boolean(userId),
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudFollowers(userId: string | null, enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.followers(userId ?? ''),
    queryFn: () => fetchSoundCloudFollowers(userId!, 30),
    enabled: available && enabled && Boolean(userId),
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudUserFollowings(userId: string | null, enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.userFollowings(userId ?? ''),
    queryFn: () => fetchSoundCloudUserFollowings(userId!, 30),
    enabled: available && enabled && Boolean(userId),
    staleTime: 2 * 60_000,
  });
}

export function useSoundCloudRelated(trackId: string | null) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.related(trackId ?? ''),
    queryFn: () => fetchSoundCloudRelated(trackId!, 25),
    enabled: available && Boolean(trackId),
    staleTime: 5 * 60_000,
  });
}

export function useSoundCloudRelatedArtists(userId: string | null, limit = 16, enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.relatedArtists(userId ?? ''),
    queryFn: () => fetchSoundCloudRelatedArtists(userId!, limit),
    enabled: available && enabled && Boolean(userId),
    staleTime: 10 * 60_000,
  });
}

export function useSoundCloudTrackDetails(trackId: string | null) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.trackDetails(trackId ?? ''),
    queryFn: () => fetchSoundCloudTrackDetails(trackId!),
    enabled: available && Boolean(trackId),
    staleTime: 5 * 60_000,
  });
}

export function useSoundCloudWaveform(trackId: string | null, waveformUrl?: string | null) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.waveform(trackId ?? ''),
    queryFn: () => fetchSoundCloudWaveform(trackId!, waveformUrl),
    enabled: available && Boolean(trackId),
    staleTime: 30 * 60_000,
    retry: false,
  });
}

export function useSoundCloudComments(trackId: string | null, limit = 60, enabled = true) {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.comments(trackId ?? '', limit),
    queryFn: () => fetchSoundCloudComments(trackId!, limit),
    enabled: available && enabled && Boolean(trackId),
    staleTime: 5 * 60_000,
  });
}

export function usePostSoundCloudComment() {
  return useMutation({
    mutationFn: ({
      trackId,
      body,
      timestampMs,
    }: {
      trackId: string;
      body: string;
      timestampMs?: number | null;
    }) => postSoundCloudComment(trackId, body, timestampMs),
    onSuccess: (created, { trackId }) => {
      const key = soundCloudKeys.comments(trackId, 60);
      const prev = queryClient.getQueryData<SoundCloudCommentsResult>(key);
      if (prev) {
        queryClient.setQueryData<SoundCloudCommentsResult>(key, {
          ...prev,
          comments: [created, ...prev.comments.filter((c) => c.id !== created.id)],
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

type UserProfileData = Awaited<ReturnType<typeof fetchSoundCloudUser>>;

function currentSoundCloudUser(): { id: string | null; name: string | null; handle: string | null } {
  const user = queryClient.getQueryData<SoundCloudAuthState>(['soundcloud', 'auth'])?.user;
  return { id: user?.id ?? null, name: user?.name ?? null, handle: user?.handle ?? null };
}

function currentSoundCloudUserId(): string | null {
  return currentSoundCloudUser().id;
}

function cancelQueries(prefixes: ReadonlyArray<readonly unknown[]>): void {
  for (const queryKey of prefixes) {
    void queryClient.cancelQueries({ queryKey });
  }
}

function invalidateQueries(prefixes: ReadonlyArray<readonly unknown[]>): void {
  for (const queryKey of prefixes) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

function markStale(queryKey: readonly unknown[]): void {
  void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
}

function prependUnique<T extends { id: string }>(items: T[], item: T): T[] {
  return [item, ...items.filter((x) => x.id !== item.id)];
}

function removeById<T extends { id: string }>(items: T[], id: string): T[] {
  if (!items.some((x) => x.id === id)) return items;
  return items.filter((x) => x.id !== id);
}

function insertAtIndexUnique<T extends { id: string }>(items: T[], item: T, index: number): T[] {
  const without = items.filter((x) => x.id !== item.id);
  const clamped = Math.max(0, Math.min(index, without.length));
  return [...without.slice(0, clamped), item, ...without.slice(clamped)];
}

/** Inserts a playlist right after the pinned `likes` virtual entry when present. */
function upsertPlaylistEntry(list: SoundCloudPlaylist[], entry: SoundCloudPlaylist): SoundCloudPlaylist[] {
  const without = list.filter((p) => p.id !== entry.id);
  const likesIdx = without.findIndex((p) => p.id === 'likes');
  if (likesIdx >= 0) {
    return [...without.slice(0, likesIdx + 1), entry, ...without.slice(likesIdx + 1)];
  }
  return [entry, ...without];
}

function replacePlaylistId(list: SoundCloudPlaylist[], oldId: string, next: SoundCloudPlaylist): SoundCloudPlaylist[] {
  const withoutNext = list.filter((p) => p.id !== next.id);
  const idx = withoutNext.findIndex((p) => p.id === oldId);
  if (idx < 0) return upsertPlaylistEntry(withoutNext, next);
  return [...withoutNext.slice(0, idx), next, ...withoutNext.slice(idx + 1)];
}

function patchTrackList(
  list: SoundCloudTrack[],
  trackId: string,
  patch: (t: SoundCloudTrack) => SoundCloudTrack,
): SoundCloudTrack[] {
  let changed = false;
  const next = list.map((t) => {
    if (t.id !== trackId) return t;
    const patched = patch(t);
    if (patched !== t) changed = true;
    return patched;
  });
  return changed ? next : list;
}

function patchPlaylistSummary(
  list: SoundCloudPlaylist[],
  playlistId: string,
  patch: (pl: SoundCloudPlaylist) => SoundCloudPlaylist,
): SoundCloudPlaylist[] {
  let changed = false;
  const next = list.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const patched = patch(pl);
    if (patched !== pl) changed = true;
    return patched;
  });
  return changed ? next : list;
}

function updateMyProfile(updater: (prev: UserProfileData) => UserProfileData): void {
  const myId = currentSoundCloudUserId();
  if (!myId) return;
  queryClient.setQueryData<UserProfileData>(soundCloudKeys.user(myId), (prev) => (prev ? updater(prev) : prev));
}

function findCachedSoundCloudTrack(trackId: string): SoundCloudTrack | null {
  const direct = queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId));
  if (direct) return direct;
  const meta = getSoundCloudTrackMeta(soundCloudTrackKey(trackId));
  if (meta) return meta;

  const streamSingle = queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed);
  const fromStream = streamSingle?.tracks.find((t) => t.id === trackId);
  if (fromStream) return fromStream;

  for (const [, data] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
    queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
  })) {
    for (const page of data?.pages ?? []) {
      const found = page.tracks.find((t) => t.id === trackId);
      if (found) return found;
    }
  }

  for (const [, data] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
    queryKey: ['soundcloud', 'library', 'reposts', 'infinite'],
  })) {
    for (const page of data?.pages ?? []) {
      const found = page.tracks.find((t) => t.id === trackId);
      if (found) return found;
    }
  }

  const reposts = queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts);
  const fromReposts = reposts?.tracks.find((t) => t.id === trackId);
  if (fromReposts) return fromReposts;

  const history = queryClient.getQueryData<SoundCloudTrack[]>(soundCloudKeys.history);
  const fromHistory = history?.find((t) => t.id === trackId);
  if (fromHistory) return fromHistory;

  for (const [, data] of queryClient.getQueriesData<SoundCloudChartsResult>({
    queryKey: ['soundcloud', 'charts'],
  })) {
    const found = data?.tracks?.find((t) => t.id === trackId);
    if (found) return found;
  }
  for (const [, data] of queryClient.getQueriesData<InfiniteData<SoundCloudChartsResult>>({
    queryKey: ['soundcloud', 'charts', 'infinite'],
  })) {
    for (const page of data?.pages ?? []) {
      const found = page.tracks?.find((t) => t.id === trackId);
      if (found) return found;
    }
  }

  for (const [, data] of queryClient.getQueriesData<SoundCloudSearchResults>({
    queryKey: ['soundcloud', 'search'],
  })) {
    const found = data?.tracks?.find((t) => t.id === trackId);
    if (found) return found;
  }

  for (const [, data] of queryClient.getQueriesData<SoundCloudTrack[]>({
    queryKey: ['soundcloud', 'related'],
  })) {
    const found = data?.find((t) => t.id === trackId);
    if (found) return found;
  }

  for (const [, data] of queryClient.getQueriesData<SoundCloudPlaylist>({
    queryKey: ['soundcloud', 'playlist'],
  })) {
    const found = data?.tracks?.find((t) => t.id === trackId);
    if (found) return found;
  }

  for (const [, data] of queryClient.getQueriesData<InfiniteData<SoundCloudPlaylist>>({
    queryKey: ['soundcloud', 'library', 'likedTracks'],
  })) {
    for (const page of data?.pages ?? []) {
      const found = page.tracks?.find((t) => t.id === trackId);
      if (found) return found;
    }
  }

  for (const [, data] of queryClient.getQueriesData<UserProfileData>({
    queryKey: ['soundcloud', 'user'],
  })) {
    if (!data) continue;
    const found =
      data.tracks?.find((t) => t.id === trackId) ??
      data.topTracks?.find((t) => t.id === trackId) ??
      data.likes?.find((t) => t.id === trackId) ??
      data.reposts?.find((t) => t.id === trackId);
    if (found) return found;
  }

  return null;
}

function findCachedSoundCloudPlaylist(playlistId: string): SoundCloudPlaylist | null {
  const direct = queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId));
  if (direct) return direct;
  const fromList = queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === playlistId);
  if (fromList) return fromList;
  const meta = getSoundCloudPlaylistMeta(playlistId);
  if (meta) return meta;

  for (const [, data] of queryClient.getQueriesData<SoundCloudSelection[]>({
    queryKey: soundCloudKeys.selections,
  })) {
    for (const sel of data ?? []) {
      const found = sel.playlists.find((p) => p.id === playlistId);
      if (found) return found;
    }
  }
  const streamSingle = queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed);
  const fromStream = streamSingle?.playlists.find((p) => p.id === playlistId);
  if (fromStream) return fromStream;

  for (const [, data] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
    queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
  })) {
    for (const page of data?.pages ?? []) {
      const found = page.playlists.find((p) => p.id === playlistId);
      if (found) return found;
    }
  }
  for (const [, data] of queryClient.getQueriesData<SoundCloudSearchResults>({
    queryKey: ['soundcloud', 'search'],
  })) {
    const found = data?.albums?.find((p) => p.id === playlistId) ?? data?.playlists?.find((p) => p.id === playlistId);
    if (found) return found;
  }
  for (const [, data] of queryClient.getQueriesData<UserProfileData>({
    queryKey: ['soundcloud', 'user'],
  })) {
    if (!data) continue;
    const found =
      data.playlists?.find((p) => p.id === playlistId) ??
      data.likedPlaylists?.find((p) => p.id === playlistId) ??
      data.repostedPlaylists?.find((p) => p.id === playlistId);
    if (found) return found;
  }
  return null;
}

function patchTrackAcrossAllCaches(
  trackId: string,
  patch: (t: SoundCloudTrack) => SoundCloudTrack,
): void {
  const cachedMeta = getSoundCloudTrackMeta(soundCloudTrackKey(trackId));
  if (cachedMeta) {
    const nextMeta = patch(cachedMeta);
    if (nextMeta !== cachedMeta) rememberSoundCloudTrack(nextMeta);
  }

  queryClient.setQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId), (prev) =>
    prev ? patch(prev) : prev,
  );
  queryClient.setQueriesData<SoundCloudStreamFeedResult>(
    { queryKey: soundCloudKeys.streamFeed },
    (prev) => {
      if (!prev || !Array.isArray(prev.tracks)) return prev;
      const tracks = patchTrackList(prev.tracks, trackId, patch);
      return tracks === prev.tracks ? prev : { ...prev, tracks };
    },
  );
  queryClient.setQueriesData<InfiniteData<SoundCloudStreamFeedResult>>(
    { queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.pages)) return prev;
      let changed = false;
      const pages = prev.pages.map((page) => {
        const tracks = patchTrackList(page.tracks, trackId, patch);
        if (tracks === page.tracks) return page;
        changed = true;
        return { ...page, tracks };
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts, (prev) => {
    if (!prev) return prev;
    const tracks = patchTrackList(prev.tracks, trackId, patch);
    return tracks === prev.tracks ? prev : { ...prev, tracks };
  });
  queryClient.setQueriesData<InfiniteData<SoundCloudStreamFeedResult>>(
    { queryKey: ['soundcloud', 'library', 'reposts', 'infinite'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.pages)) return prev;
      let changed = false;
      const pages = prev.pages.map((page) => {
        const tracks = patchTrackList(page.tracks, trackId, patch);
        if (tracks === page.tracks) return page;
        changed = true;
        return { ...page, tracks };
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
  queryClient.setQueriesData<SoundCloudChartsResult>(
    { queryKey: ['soundcloud', 'charts'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.tracks)) return prev;
      const tracks = patchTrackList(prev.tracks, trackId, patch);
      return tracks === prev.tracks ? prev : { ...prev, tracks };
    },
  );
  queryClient.setQueriesData<InfiniteData<SoundCloudChartsResult>>(
    { queryKey: ['soundcloud', 'charts', 'infinite'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.pages)) return prev;
      let changed = false;
      const pages = prev.pages.map((page) => {
        if (!Array.isArray(page?.tracks)) return page;
        const tracks = patchTrackList(page.tracks, trackId, patch);
        if (tracks === page.tracks) return page;
        changed = true;
        return { ...page, tracks };
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
  queryClient.setQueriesData<SoundCloudSearchResults>(
    { queryKey: ['soundcloud', 'search'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.tracks)) return prev;
      const tracks = patchTrackList(prev.tracks, trackId, patch);
      return tracks === prev.tracks ? prev : { ...prev, tracks };
    },
  );
  queryClient.setQueriesData<SoundCloudSearchResults>(
    { queryKey: ['soundcloud', 'resolve'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.tracks)) return prev;
      const tracks = patchTrackList(prev.tracks, trackId, patch);
      return tracks === prev.tracks ? prev : { ...prev, tracks };
    },
  );
  queryClient.setQueriesData<SoundCloudTrack[]>(
    { queryKey: ['soundcloud', 'related'] },
    (prev) => (prev ? patchTrackList(prev, trackId, patch) : prev),
  );
  queryClient.setQueryData<SoundCloudTrack[]>(soundCloudKeys.history, (prev) =>
    prev ? patchTrackList(prev, trackId, patch) : prev,
  );
  queryClient.setQueriesData<SoundCloudPlaylist>(
    { queryKey: ['soundcloud', 'playlist'] },
    (prev) => {
      if (!prev?.tracks) return prev;
      const tracks = patchTrackList(prev.tracks, trackId, patch);
      return tracks === prev.tracks ? prev : { ...prev, tracks };
    },
  );
  queryClient.setQueriesData<InfiniteData<SoundCloudPlaylist>>(
    { queryKey: ['soundcloud', 'library', 'likedTracks'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.pages)) return prev;
      let changed = false;
      const pages = prev.pages.map((page) => {
        if (!page.tracks) return page;
        const tracks = patchTrackList(page.tracks, trackId, patch);
        if (tracks === page.tracks) return page;
        changed = true;
        return { ...page, tracks };
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
  queryClient.setQueriesData<UserProfileData>(
    { queryKey: ['soundcloud', 'user'] },
    (prev) => {
      if (!prev) return prev;
      const tracks = patchTrackList(prev.tracks ?? [], trackId, patch);
      const topTracks = prev.topTracks ? patchTrackList(prev.topTracks, trackId, patch) : prev.topTracks;
      const likes = patchTrackList(prev.likes ?? [], trackId, patch);
      const reposts = patchTrackList(prev.reposts ?? [], trackId, patch);
      if (tracks === prev.tracks && topTracks === prev.topTracks && likes === prev.likes && reposts === prev.reposts) {
        return prev;
      }
      return { ...prev, tracks, ...(topTracks !== undefined ? { topTracks } : {}), likes, reposts };
    },
  );
}

function updateLikedTracksCaches(
  trackId: string,
  liked: boolean,
  trackMeta: SoundCloudTrack | null,
  restoreIndex?: number,
): void {
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'), (prev) => {
    if (!prev) return prev;
    const prevTracks = prev.tracks ?? [];
    const nextTracks = liked
      ? trackMeta
        ? restoreIndex !== undefined
          ? insertAtIndexUnique(prevTracks, trackMeta, restoreIndex)
          : prependUnique(prevTracks, trackMeta)
        : prevTracks
      : removeById(prevTracks, trackId);
    if (nextTracks === prevTracks) return prev;
    return {
      ...prev,
      tracks: nextTracks,
      trackCount: nextTracks.length,
      artworkUrl: nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? prev.artworkUrl,
    };
  });

  queryClient.setQueriesData<InfiniteData<SoundCloudPlaylist>>(
    { queryKey: ['soundcloud', 'library', 'likedTracks'] },
    (prev) => {
      if (!prev || prev.pages.length === 0) return prev;
      let changed = false;
      const pages = prev.pages.map((page, idx) => {
        const currentTracks = page.tracks ?? [];
        const nextTracks = liked
          ? idx === 0 && trackMeta
            ? restoreIndex !== undefined
              ? insertAtIndexUnique(currentTracks, trackMeta, restoreIndex)
              : prependUnique(currentTracks, trackMeta)
            : currentTracks
          : removeById(currentTracks, trackId);
        if (nextTracks === currentTracks) return page;
        changed = true;
        const delta = nextTracks.length - currentTracks.length;
        return {
          ...page,
          tracks: nextTracks,
          trackCount: Math.max(0, (page.trackCount ?? currentTracks.length) + delta),
          artworkUrl: idx === 0 ? (nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? page.artworkUrl) : page.artworkUrl,
        };
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
}

function updateRepostsCaches(
  updater: (page: SoundCloudStreamFeedResult, isFirstPage: boolean) => SoundCloudStreamFeedResult,
): void {
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts, (prev) =>
    prev ? updater(prev, true) : prev,
  );
  queryClient.setQueriesData<InfiniteData<SoundCloudStreamFeedResult>>(
    { queryKey: ['soundcloud', 'library', 'reposts', 'infinite'] },
    (prev) => {
      if (!prev || prev.pages.length === 0) return prev;
      return {
        ...prev,
        pages: prev.pages.map((page, idx) => updater(page, idx === 0)),
      };
    },
  );
}

function updateStreamFeedCaches(
  updater: (page: SoundCloudStreamFeedResult, isFirstPage: boolean) => SoundCloudStreamFeedResult,
): void {
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed, (prev) =>
    prev && Array.isArray(prev.tracks) && Array.isArray(prev.playlists) ? updater(prev, true) : prev,
  );
  queryClient.setQueriesData<InfiniteData<SoundCloudStreamFeedResult>>(
    { queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'] },
    (prev) => {
      if (!prev || !Array.isArray(prev.pages) || prev.pages.length === 0) return prev;
      let changed = false;
      const pages = prev.pages.map((page, idx) => {
        if (!page || !Array.isArray(page.tracks) || !Array.isArray(page.playlists)) return page;
        const next = updater(page, idx === 0);
        if (next !== page) changed = true;
        return next;
      });
      return changed ? { ...prev, pages } : prev;
    },
  );
}

function toggleListId(ids: string[], id: string, present: boolean): string[] {
  const has = ids.includes(id);
  if (present && has) return ids;
  if (!present && !has) return ids;
  return present ? [...ids, id] : ids.filter((x) => x !== id);
}

function mutateLibraryState(updater: (prev: SoundCloudLibraryState) => SoundCloudLibraryState) {
  const prev = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
  queryClient.setQueryData<SoundCloudLibraryState>(
    soundCloudKeys.libraryState,
    updater(prev ?? EMPTY_LIBRARY_STATE),
  );
  return prev;
}

function playlistMetaFor(playlistId: string): SoundCloudPlaylist | null {
  return findCachedSoundCloudPlaylist(playlistId);
}

function patchPlaylistAcrossLists(
  playlistId: string,
  patch: (pl: SoundCloudPlaylist) => SoundCloudPlaylist,
): void {
  const cachedMeta = getSoundCloudPlaylistMeta(playlistId);
  if (cachedMeta) {
    const nextMeta = patch(cachedMeta);
    if (nextMeta !== cachedMeta) rememberSoundCloudPlaylist(nextMeta);
  }
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
    prev ? patchPlaylistSummary(prev, playlistId, patch) : prev,
  );
  updateRepostsCaches((page) => {
    const playlists = patchPlaylistSummary(page.playlists, playlistId, patch);
    return playlists === page.playlists ? page : { ...page, playlists };
  });
  updateStreamFeedCaches((page) => {
    const playlists = patchPlaylistSummary(page.playlists, playlistId, patch);
    return playlists === page.playlists ? page : { ...page, playlists };
  });
  queryClient.setQueryData<SoundCloudSelection[]>(soundCloudKeys.selections, (prev) => {
    if (!prev) return prev;
    let changed = false;
    const next = prev.map((sel) => {
      const playlists = patchPlaylistSummary(sel.playlists, playlistId, patch);
      if (playlists === sel.playlists) return sel;
      changed = true;
      return { ...sel, playlists };
    });
    return changed ? next : prev;
  });
  queryClient.setQueriesData<SoundCloudSearchResults>(
    { queryKey: ['soundcloud', 'search'] },
    (prev) => {
      if (!prev) return prev;
      const playlists = prev.playlists ? patchPlaylistSummary(prev.playlists, playlistId, patch) : prev.playlists;
      const albums = prev.albums ? patchPlaylistSummary(prev.albums, playlistId, patch) : prev.albums;
      if (playlists === prev.playlists && albums === prev.albums) return prev;
      return { ...prev, playlists, ...(albums !== undefined ? { albums } : {}) };
    },
  );
  queryClient.setQueriesData<UserProfileData>(
    { queryKey: ['soundcloud', 'user'] },
    (prev) => {
      if (!prev) return prev;
      const playlists = patchPlaylistSummary(prev.playlists ?? [], playlistId, patch);
      const likedPlaylists = patchPlaylistSummary(prev.likedPlaylists ?? [], playlistId, patch);
      const repostedPlaylists = patchPlaylistSummary(prev.repostedPlaylists ?? [], playlistId, patch);
      if (
        playlists === prev.playlists &&
        likedPlaylists === prev.likedPlaylists &&
        repostedPlaylists === prev.repostedPlaylists
      ) {
        return prev;
      }
      return { ...prev, playlists, likedPlaylists, repostedPlaylists };
    },
  );
}

function removePlaylistAcrossLists(playlistId: string): void {
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
    prev ? removeById(prev, playlistId) : prev,
  );
  updateRepostsCaches((page) => {
    const playlists = removeById(page.playlists, playlistId);
    return playlists === page.playlists ? page : { ...page, playlists };
  });
  updateStreamFeedCaches((page) => {
    const playlists = removeById(page.playlists, playlistId);
    if (playlists === page.playlists && !page.playlistActivity?.[playlistId]) return page;
    const playlistActivity = page.playlistActivity ? { ...page.playlistActivity } : undefined;
    if (playlistActivity) delete playlistActivity[playlistId];
    return { ...page, playlists, playlistActivity };
  });
  updateMyProfile((prev) => ({
    ...prev,
    playlists: removeById(prev.playlists, playlistId),
    likedPlaylists: removeById(prev.likedPlaylists, playlistId),
    repostedPlaylists: removeById(prev.repostedPlaylists, playlistId),
  }));
}

export function useSetSoundCloudTrackLike() {
  return useMutation({
    mutationFn: ({ trackId, liked }: { trackId: string; liked: boolean; trackMeta?: SoundCloudTrack | null }) =>
      runSoundCloudWriteWithVerification('Like track', () => setSoundCloudTrackLike(trackId, liked)),
    onMutate: ({ trackId, liked, trackMeta: explicitMeta }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.playlist('likes'),
        ['soundcloud', 'library', 'likedTracks'],
        soundCloudKeys.trackDetails(trackId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasLiked = (prevState?.likedTrackIds ?? []).includes(trackId);
      const trackMeta = explicitMeta ?? findCachedSoundCloudTrack(trackId);
      const prevCount = trackMeta?.likesCount ?? null;
      const delta = wasLiked !== liked ? (liked ? 1 : -1) : 0;

      const prevLikesIdx =
        queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'))?.tracks?.findIndex((t) => t.id === trackId) ?? -1;
      const prevProfileLikesIdx = myId
        ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId))?.likes?.findIndex((t) => t.id === trackId) ?? -1
        : -1;

      beginTrackLikeGuard(trackId, liked, trackMeta, seq, delta, prevCount);

      mutateLibraryState((s) => ({
        ...s,
        likedTrackIds: toggleListId(s.likedTrackIds, trackId, liked),
      }));
      updateLikedTracksCaches(trackId, liked, trackMeta);

      if (delta !== 0) {
        patchTrackAcrossAllCaches(trackId, (prev) =>
          prev.likesCount != null ? { ...prev, likesCount: Math.max(0, prev.likesCount + delta) } : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          user:
            prev.user.likesCount != null
              ? { ...prev.user, likesCount: Math.max(0, prev.user.likesCount + delta) }
              : prev.user,
          likes: liked
            ? trackMeta
              ? prependUnique(prev.likes, trackMeta.likesCount != null ? { ...trackMeta, likesCount: Math.max(0, trackMeta.likesCount + delta) } : trackMeta)
              : prev.likes
            : removeById(prev.likes, trackId),
        }));
      }
      return { seq, prefixes, wasLiked, delta, trackMeta, prevLikesIdx, prevProfileLikesIdx };
    },
    onError: (err, { trackId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releaseTrackLikeGuard(trackId, ctx.seq, -ctx.delta);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releaseTrackLikeGuard(trackId, ctx.seq, -ctx.delta);
      if (ctx.delta !== 0) {
        patchTrackAcrossAllCaches(trackId, (prev) =>
          prev.likesCount != null ? { ...prev, likesCount: Math.max(0, prev.likesCount - ctx.delta) } : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          user:
            prev.user.likesCount != null
              ? { ...prev.user, likesCount: Math.max(0, prev.user.likesCount - ctx.delta) }
              : prev.user,
        }));
      }
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        likedTrackIds: toggleListId(s.likedTrackIds, trackId, ctx.wasLiked),
      }));
      updateLikedTracksCaches(
        trackId,
        ctx.wasLiked,
        ctx.trackMeta,
        ctx.wasLiked && ctx.prevLikesIdx >= 0 ? ctx.prevLikesIdx : undefined,
      );
      if (ctx.delta !== 0) {
        updateMyProfile((prev) => ({
          ...prev,
          likes: ctx.wasLiked
            ? ctx.trackMeta
              ? ctx.prevProfileLikesIdx >= 0
                ? insertAtIndexUnique(prev.likes, ctx.trackMeta, ctx.prevProfileLikesIdx)
                : prependUnique(prev.likes, ctx.trackMeta)
              : prev.likes
            : removeById(prev.likes, trackId),
        }));
      }
    },
    onSuccess: (_data, { trackId }, ctx) => {
      if (ctx) confirmTrackLikeGuard(trackId, ctx.seq);
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.playlist('likes'));
      markStale(['soundcloud', 'library', 'likedTracks']);
      markStale(soundCloudKeys.trackDetails(trackId));
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useSetSoundCloudTrackRepost() {
  return useMutation({
    mutationFn: ({ trackId, reposted }: { trackId: string; reposted: boolean; trackMeta?: SoundCloudTrack | null }) =>
      runSoundCloudWriteWithVerification('Repost track', () => setSoundCloudTrackRepost(trackId, reposted)),
    onMutate: ({ trackId, reposted, trackMeta: explicitMeta }) => {
      const seq = nextSoundCloudMutationSeq();
      const myUser = currentSoundCloudUser();
      const myId = myUser.id;
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        ['soundcloud', 'library', 'reposts', 'infinite'],
        soundCloudKeys.streamFeed,
        ['soundcloud', 'library', 'streamFeed', 'infinite'],
        soundCloudKeys.trackDetails(trackId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasReposted = (prevState?.repostedTrackIds ?? []).includes(trackId);
      const trackMeta = explicitMeta ?? findCachedSoundCloudTrack(trackId);
      const prevCount = trackMeta?.repostsCount ?? null;
      const delta = wasReposted !== reposted ? (reposted ? 1 : -1) : 0;

      const prevRepostsIdx =
        queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.tracks?.findIndex((t) => t.id === trackId) ?? -1;
      const prevProfileRepostsIdx = myId
        ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId))?.reposts?.findIndex((t) => t.id === trackId) ?? -1
        : -1;
      // Save only this track's prior position & activity in streamFeed for precise rollback.
      const prevStreamEntryByKey = new Map<string, { idx: number; activity: SoundCloudStreamFeedResult['trackActivity'] extends Record<string, infer A> | undefined ? A | undefined : never }>();
      for (const [k, data] of queryClient.getQueriesData<SoundCloudStreamFeedResult>({ queryKey: soundCloudKeys.streamFeed })) {
        if (!data?.tracks) continue;
        prevStreamEntryByKey.set(JSON.stringify(k), {
          idx: data.tracks.findIndex((t) => t.id === trackId),
          activity: data.trackActivity?.[trackId],
        });
      }
      for (const [k, data] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
        queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
      })) {
        const page0 = data?.pages?.[0];
        if (!page0?.tracks) continue;
        prevStreamEntryByKey.set(JSON.stringify(k), {
          idx: page0.tracks.findIndex((t) => t.id === trackId),
          activity: page0.trackActivity?.[trackId],
        });
      }

      beginTrackRepostGuard(trackId, reposted, trackMeta, seq, delta, prevCount);

      mutateLibraryState((s) => ({
        ...s,
        repostedTrackIds: toggleListId(s.repostedTrackIds, trackId, reposted),
      }));
      updateRepostsCaches((page, isFirst) => ({
        ...page,
        tracks: reposted
          ? isFirst && trackMeta
            ? prependUnique(page.tracks, trackMeta)
            : page.tracks
          : removeById(page.tracks, trackId),
      }));
      updateStreamFeedCaches((page, isFirst) => {
        const applied = applySelfRepostToStreamItem(
          page.tracks,
          page.trackActivity,
          trackId,
          reposted,
          trackMeta,
          myUser,
          isFirst,
          0,
        );
        if (!applied.changed) return page;
        return { ...page, tracks: applied.items, trackActivity: applied.activity };
      });

      if (delta !== 0) {
        patchTrackAcrossAllCaches(trackId, (prev) =>
          prev.repostsCount != null ? { ...prev, repostsCount: Math.max(0, prev.repostsCount + delta) } : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          reposts: reposted
            ? trackMeta
              ? prependUnique(prev.reposts, trackMeta.repostsCount != null ? { ...trackMeta, repostsCount: Math.max(0, trackMeta.repostsCount + delta) } : trackMeta)
              : prev.reposts
            : removeById(prev.reposts, trackId),
        }));
      }
      return { seq, prefixes, wasReposted, delta, trackMeta, prevRepostsIdx, prevProfileRepostsIdx, prevStreamEntryByKey, myUser };
    },
    onError: (err, { trackId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releaseTrackRepostGuard(trackId, ctx.seq, -ctx.delta);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releaseTrackRepostGuard(trackId, ctx.seq, -ctx.delta);
      if (ctx.delta !== 0) {
        patchTrackAcrossAllCaches(trackId, (prev) =>
          prev.repostsCount != null ? { ...prev, repostsCount: Math.max(0, prev.repostsCount - ctx.delta) } : prev,
        );
      }
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        repostedTrackIds: toggleListId(s.repostedTrackIds, trackId, ctx.wasReposted),
      }));
      updateRepostsCaches((page, isFirst) => ({
        ...page,
        tracks: ctx.wasReposted
          ? isFirst && ctx.trackMeta
            ? ctx.prevRepostsIdx >= 0
              ? insertAtIndexUnique(page.tracks, ctx.trackMeta, ctx.prevRepostsIdx)
              : prependUnique(page.tracks, ctx.trackMeta)
            : page.tracks
          : removeById(page.tracks, trackId),
      }));
      const restoreStreamPage = (key: readonly unknown[], page: SoundCloudStreamFeedResult, isFirst: boolean): SoundCloudStreamFeedResult => {
        if (!isFirst) return page;
        const saved = ctx.prevStreamEntryByKey.get(JSON.stringify(key));
        if (!saved) {
          const applied = applySelfRepostToStreamItem(page.tracks, page.trackActivity, trackId, ctx.wasReposted, ctx.trackMeta, ctx.myUser, true, 0);
          return applied.changed ? { ...page, tracks: applied.items, trackActivity: applied.activity } : page;
        }
        const nextActivity = { ...(page.trackActivity ?? {}) };
        if (saved.activity) nextActivity[trackId] = saved.activity;
        else delete nextActivity[trackId];
        const nextTracks =
          saved.idx >= 0 && ctx.trackMeta
            ? insertAtIndexUnique(page.tracks, ctx.trackMeta, saved.idx)
            : removeById(page.tracks, trackId);
        return { ...page, tracks: nextTracks, trackActivity: nextActivity };
      };
      for (const [k] of queryClient.getQueriesData<SoundCloudStreamFeedResult>({ queryKey: soundCloudKeys.streamFeed })) {
        queryClient.setQueryData<SoundCloudStreamFeedResult>(k, (prev) => (prev ? restoreStreamPage(k, prev, true) : prev));
      }
      for (const [k] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
        queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
      })) {
        queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(k, (prev) => {
          if (!prev || prev.pages.length === 0) return prev;
          return { ...prev, pages: prev.pages.map((p, idx) => restoreStreamPage(k, p, idx === 0)) };
        });
      }
      if (ctx.delta !== 0) {
        updateMyProfile((prev) => ({
          ...prev,
          reposts: ctx.wasReposted
            ? ctx.trackMeta
              ? ctx.prevProfileRepostsIdx >= 0
                ? insertAtIndexUnique(prev.reposts, ctx.trackMeta, ctx.prevProfileRepostsIdx)
                : prependUnique(prev.reposts, ctx.trackMeta)
              : prev.reposts
            : removeById(prev.reposts, trackId),
        }));
      }
    },
    onSuccess: (_data, { trackId }, ctx) => {
      if (ctx) confirmTrackRepostGuard(trackId, ctx.seq);
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
      markStale(['soundcloud', 'library', 'reposts', 'infinite']);
      markStale(soundCloudKeys.streamFeed);
      markStale(['soundcloud', 'library', 'streamFeed', 'infinite']);
      markStale(soundCloudKeys.trackDetails(trackId));
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useSetSoundCloudPlaylistLike() {
  return useMutation({
    mutationFn: ({ playlistId, liked }: { playlistId: string; liked: boolean; playlistMeta?: SoundCloudPlaylist | null }) =>
      runSoundCloudWriteWithVerification('Like playlist', () => setSoundCloudPlaylistLike(playlistId, liked)),
    onMutate: ({ playlistId, liked, playlistMeta: explicitMeta }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.playlists,
        soundCloudKeys.playlist(playlistId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasLiked = (prevState?.likedPlaylistIds ?? []).includes(playlistId);
      const isOwned = (prevState?.ownedPlaylistIds ?? []).includes(playlistId);
      const meta = explicitMeta ?? playlistMetaFor(playlistId);
      const prevCount = meta?.likesCount ?? null;
      const delta = wasLiked !== liked ? (liked ? 1 : -1) : 0;

      const prevPlaylistsIdx =
        queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.findIndex((p) => p.id === playlistId) ?? -1;
      const prevProfileLikedIdx = myId
        ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId))?.likedPlaylists?.findIndex((p) => p.id === playlistId) ?? -1
        : -1;

      beginPlaylistLikeGuard(playlistId, liked, meta, seq, delta, prevCount);

      mutateLibraryState((s) => ({
        ...s,
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, liked),
      }));

      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) => {
        if (!prev) return prev;
        if (liked) return meta ? upsertPlaylistEntry(prev, meta) : prev;
        return isOwned ? prev : removeById(prev, playlistId);
      });

      if (delta !== 0) {
        const patchLikes = (pl: SoundCloudPlaylist) =>
          pl.likesCount != null ? { ...pl, likesCount: Math.max(0, pl.likesCount + delta) } : pl;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev ? patchLikes(prev) : prev,
        );
        patchPlaylistAcrossLists(playlistId, patchLikes);
        updateMyProfile((prev) => ({
          ...prev,
          likedPlaylists: liked
            ? meta
              ? prependUnique(prev.likedPlaylists, patchLikes(meta))
              : prev.likedPlaylists
            : removeById(prev.likedPlaylists, playlistId),
        }));
      }
      return { seq, prefixes, wasLiked, isOwned, delta, meta, prevPlaylistsIdx, prevProfileLikedIdx };
    },
    onError: (err, { playlistId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releasePlaylistLikeGuard(playlistId, ctx.seq, -ctx.delta);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releasePlaylistLikeGuard(playlistId, ctx.seq, -ctx.delta);
      if (ctx.delta !== 0) {
        const revertLikes = (pl: SoundCloudPlaylist) =>
          pl.likesCount != null ? { ...pl, likesCount: Math.max(0, pl.likesCount - ctx.delta) } : pl;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev ? revertLikes(prev) : prev,
        );
        patchPlaylistAcrossLists(playlistId, revertLikes);
      }
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, ctx.wasLiked),
      }));
      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) => {
        if (!prev) return prev;
        if (ctx.wasLiked) {
          return ctx.meta
            ? ctx.prevPlaylistsIdx >= 0
              ? insertAtIndexUnique(prev, ctx.meta, ctx.prevPlaylistsIdx)
              : upsertPlaylistEntry(prev, ctx.meta)
            : prev;
        }
        return ctx.isOwned ? prev : removeById(prev, playlistId);
      });
      if (ctx.delta !== 0) {
        updateMyProfile((prev) => ({
          ...prev,
          likedPlaylists: ctx.wasLiked
            ? ctx.meta
              ? ctx.prevProfileLikedIdx >= 0
                ? insertAtIndexUnique(prev.likedPlaylists, ctx.meta, ctx.prevProfileLikedIdx)
                : prependUnique(prev.likedPlaylists, ctx.meta)
              : prev.likedPlaylists
            : removeById(prev.likedPlaylists, playlistId),
        }));
      }
    },
    onSuccess: (_data, { playlistId }, ctx) => {
      if (ctx) confirmPlaylistLikeGuard(playlistId, ctx.seq);
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.playlists);
      markStale(soundCloudKeys.playlist(playlistId));
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useSetSoundCloudPlaylistRepost() {
  return useMutation({
    mutationFn: ({ playlistId, reposted }: { playlistId: string; reposted: boolean; playlistMeta?: SoundCloudPlaylist | null }) =>
      runSoundCloudWriteWithVerification('Repost playlist', () => setSoundCloudPlaylistRepost(playlistId, reposted)),
    onMutate: ({ playlistId, reposted, playlistMeta: explicitMeta }) => {
      const seq = nextSoundCloudMutationSeq();
      const myUser = currentSoundCloudUser();
      const myId = myUser.id;
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        ['soundcloud', 'library', 'reposts', 'infinite'],
        soundCloudKeys.streamFeed,
        ['soundcloud', 'library', 'streamFeed', 'infinite'],
        soundCloudKeys.playlist(playlistId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasReposted = (prevState?.repostedPlaylistIds ?? []).includes(playlistId);
      const meta = explicitMeta ?? playlistMetaFor(playlistId);
      const prevCount = meta?.repostsCount ?? null;
      const delta = wasReposted !== reposted ? (reposted ? 1 : -1) : 0;

      const prevRepostsIdx =
        queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.playlists?.findIndex((p) => p.id === playlistId) ?? -1;
      const prevProfileRepostedIdx = myId
        ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId))?.repostedPlaylists?.findIndex((p) => p.id === playlistId) ?? -1
        : -1;
      const prevStreamEntryByKey = new Map<string, { idx: number; activity: SoundCloudStreamFeedResult['playlistActivity'] extends Record<string, infer A> | undefined ? A | undefined : never }>();
      for (const [k, data] of queryClient.getQueriesData<SoundCloudStreamFeedResult>({ queryKey: soundCloudKeys.streamFeed })) {
        if (!data?.playlists) continue;
        prevStreamEntryByKey.set(JSON.stringify(k), {
          idx: data.playlists.findIndex((p) => p.id === playlistId),
          activity: data.playlistActivity?.[playlistId],
        });
      }
      for (const [k, data] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
        queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
      })) {
        const page0 = data?.pages?.[0];
        if (!page0?.playlists) continue;
        prevStreamEntryByKey.set(JSON.stringify(k), {
          idx: page0.playlists.findIndex((p) => p.id === playlistId),
          activity: page0.playlistActivity?.[playlistId],
        });
      }

      beginPlaylistRepostGuard(playlistId, reposted, meta, seq, delta, prevCount);

      mutateLibraryState((s) => ({
        ...s,
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, reposted),
      }));

      updateRepostsCaches((page, isFirst) => ({
        ...page,
        playlists: reposted
          ? isFirst && meta
            ? prependUnique(page.playlists, meta)
            : page.playlists
          : removeById(page.playlists, playlistId),
      }));

      updateStreamFeedCaches((page, isFirst) => {
        const applied = applySelfRepostToStreamItem(
          page.playlists,
          page.playlistActivity,
          playlistId,
          reposted,
          meta,
          myUser,
          isFirst,
          0,
        );
        if (!applied.changed) return page;
        return { ...page, playlists: applied.items, playlistActivity: applied.activity };
      });

      if (delta !== 0) {
        const patchReposts = (pl: SoundCloudPlaylist) =>
          pl.repostsCount != null ? { ...pl, repostsCount: Math.max(0, pl.repostsCount + delta) } : pl;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev ? patchReposts(prev) : prev,
        );
        patchPlaylistAcrossLists(playlistId, patchReposts);
        updateMyProfile((prev) => ({
          ...prev,
          repostedPlaylists: reposted
            ? meta
              ? prependUnique(prev.repostedPlaylists, patchReposts(meta))
              : prev.repostedPlaylists
            : removeById(prev.repostedPlaylists, playlistId),
        }));
      }
      return { seq, prefixes, wasReposted, delta, meta, prevRepostsIdx, prevProfileRepostedIdx, prevStreamEntryByKey, myUser };
    },
    onError: (err, { playlistId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releasePlaylistRepostGuard(playlistId, ctx.seq, -ctx.delta);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releasePlaylistRepostGuard(playlistId, ctx.seq, -ctx.delta);
      if (ctx.delta !== 0) {
        const revertReposts = (pl: SoundCloudPlaylist) =>
          pl.repostsCount != null ? { ...pl, repostsCount: Math.max(0, pl.repostsCount - ctx.delta) } : pl;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev ? revertReposts(prev) : prev,
        );
        patchPlaylistAcrossLists(playlistId, revertReposts);
      }
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, ctx.wasReposted),
      }));
      updateRepostsCaches((page, isFirst) => ({
        ...page,
        playlists: ctx.wasReposted
          ? isFirst && ctx.meta
            ? ctx.prevRepostsIdx >= 0
              ? insertAtIndexUnique(page.playlists, ctx.meta, ctx.prevRepostsIdx)
              : prependUnique(page.playlists, ctx.meta)
            : page.playlists
          : removeById(page.playlists, playlistId),
      }));
      const restoreStreamPage = (key: readonly unknown[], page: SoundCloudStreamFeedResult, isFirst: boolean): SoundCloudStreamFeedResult => {
        if (!isFirst) return page;
        const saved = ctx.prevStreamEntryByKey.get(JSON.stringify(key));
        if (!saved) {
          const applied = applySelfRepostToStreamItem(page.playlists, page.playlistActivity, playlistId, ctx.wasReposted, ctx.meta, ctx.myUser, true, 0);
          return applied.changed ? { ...page, playlists: applied.items, playlistActivity: applied.activity } : page;
        }
        const nextActivity = { ...(page.playlistActivity ?? {}) };
        if (saved.activity) nextActivity[playlistId] = saved.activity;
        else delete nextActivity[playlistId];
        const nextPlaylists =
          saved.idx >= 0 && ctx.meta
            ? insertAtIndexUnique(page.playlists, ctx.meta, saved.idx)
            : removeById(page.playlists, playlistId);
        return { ...page, playlists: nextPlaylists, playlistActivity: nextActivity };
      };
      for (const [k] of queryClient.getQueriesData<SoundCloudStreamFeedResult>({ queryKey: soundCloudKeys.streamFeed })) {
        queryClient.setQueryData<SoundCloudStreamFeedResult>(k, (prev) => (prev ? restoreStreamPage(k, prev, true) : prev));
      }
      for (const [k] of queryClient.getQueriesData<InfiniteData<SoundCloudStreamFeedResult>>({
        queryKey: ['soundcloud', 'library', 'streamFeed', 'infinite'],
      })) {
        queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(k, (prev) => {
          if (!prev || prev.pages.length === 0) return prev;
          return { ...prev, pages: prev.pages.map((p, idx) => restoreStreamPage(k, p, idx === 0)) };
        });
      }
      if (ctx.delta !== 0) {
        updateMyProfile((prev) => ({
          ...prev,
          repostedPlaylists: ctx.wasReposted
            ? ctx.meta
              ? ctx.prevProfileRepostedIdx >= 0
                ? insertAtIndexUnique(prev.repostedPlaylists, ctx.meta, ctx.prevProfileRepostedIdx)
                : prependUnique(prev.repostedPlaylists, ctx.meta)
              : prev.repostedPlaylists
            : removeById(prev.repostedPlaylists, playlistId),
        }));
      }
    },
    onSuccess: (_data, { playlistId }, ctx) => {
      if (ctx) confirmPlaylistRepostGuard(playlistId, ctx.seq);
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
      markStale(['soundcloud', 'library', 'reposts', 'infinite']);
      markStale(soundCloudKeys.streamFeed);
      markStale(['soundcloud', 'library', 'streamFeed', 'infinite']);
      markStale(soundCloudKeys.playlist(playlistId));
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useSetSoundCloudFollow() {
  return useMutation({
    mutationFn: ({ userId, following }: { userId: string; following: boolean }) =>
      runSoundCloudWriteWithVerification('Follow user', () => setSoundCloudFollow(userId, following)),
    onMutate: ({ userId, following }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.following,
        soundCloudKeys.user(userId),
        ...(myId
          ? [soundCloudKeys.user(myId), soundCloudKeys.userFollowings(myId), ['soundcloud', 'userFollowings', 'infinite', myId]]
          : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasFollowing = (prevState?.followingIds ?? []).includes(userId);
      const targetUser = queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(userId))?.user ?? null;
      const myUser = myId ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId))?.user ?? null : null;
      const delta = wasFollowing !== following ? (following ? 1 : -1) : 0;

      const prevFollowingIdx =
        queryClient.getQueryData<SoundCloudUser[]>(soundCloudKeys.following)?.findIndex((u) => u.id === userId) ?? -1;

      beginFollowGuard(userId, myId, following, targetUser, seq, delta, targetUser?.followersCount, myUser?.followingsCount);

      mutateLibraryState((s) => ({
        ...s,
        followingIds: toggleListId(s.followingIds, userId, following),
      }));
      if (delta !== 0) {
        queryClient.setQueryData<UserProfileData>(soundCloudKeys.user(userId), (prev) =>
          prev && prev.user.followersCount != null
            ? {
                ...prev,
                user: { ...prev.user, followersCount: Math.max(0, prev.user.followersCount + delta) },
              }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          user:
            prev.user.followingsCount != null
              ? { ...prev.user, followingsCount: Math.max(0, prev.user.followingsCount + delta) }
              : prev.user,
        }));
        queryClient.setQueryData<SoundCloudUser[]>(soundCloudKeys.following, (prev) => {
          if (!prev) return prev;
          return following ? (targetUser ? prependUnique(prev, targetUser) : prev) : removeById(prev, userId);
        });
        if (myId) {
          queryClient.setQueryData<SoundCloudUsersPage>(soundCloudKeys.userFollowings(myId), (prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              users: following
                ? targetUser
                  ? prependUnique(prev.users, targetUser)
                  : prev.users
                : removeById(prev.users, userId),
            };
          });
          queryClient.setQueriesData<InfiniteData<SoundCloudUsersPage>>(
            { queryKey: ['soundcloud', 'userFollowings', 'infinite', myId] },
            (prev) => {
              if (!prev || prev.pages.length === 0) return prev;
              return {
                ...prev,
                pages: prev.pages.map((page, idx) => ({
                  ...page,
                  users: following
                    ? idx === 0 && targetUser
                      ? prependUnique(page.users, targetUser)
                      : page.users
                    : removeById(page.users, userId),
                })),
              };
            },
          );
        }
      }
      return { seq, prefixes, myId, wasFollowing, delta, targetUser, prevFollowingIdx };
    },
    onError: (err, { userId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releaseFollowGuard(userId, ctx.myId, ctx.seq, -ctx.delta);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releaseFollowGuard(userId, ctx.myId, ctx.seq, -ctx.delta);
      if (ctx.delta !== 0) {
        queryClient.setQueryData<UserProfileData>(soundCloudKeys.user(userId), (prev) =>
          prev && prev.user.followersCount != null
            ? {
                ...prev,
                user: { ...prev.user, followersCount: Math.max(0, prev.user.followersCount - ctx.delta) },
              }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          user:
            prev.user.followingsCount != null
              ? { ...prev.user, followingsCount: Math.max(0, prev.user.followingsCount - ctx.delta) }
              : prev.user,
        }));
      }
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        followingIds: toggleListId(s.followingIds, userId, ctx.wasFollowing),
      }));
      if (ctx.delta !== 0) {
        queryClient.setQueryData<SoundCloudUser[]>(soundCloudKeys.following, (prev) => {
          if (!prev) return prev;
          return ctx.wasFollowing
            ? ctx.targetUser
              ? ctx.prevFollowingIdx >= 0
                ? insertAtIndexUnique(prev, ctx.targetUser, ctx.prevFollowingIdx)
                : prependUnique(prev, ctx.targetUser)
              : prev
            : removeById(prev, userId);
        });
        if (ctx.myId) {
          queryClient.setQueryData<SoundCloudUsersPage>(soundCloudKeys.userFollowings(ctx.myId), (prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              users: ctx.wasFollowing
                ? ctx.targetUser
                  ? prependUnique(prev.users, ctx.targetUser)
                  : prev.users
                : removeById(prev.users, userId),
            };
          });
          queryClient.setQueriesData<InfiniteData<SoundCloudUsersPage>>(
            { queryKey: ['soundcloud', 'userFollowings', 'infinite', ctx.myId] },
            (prev) => {
              if (!prev || prev.pages.length === 0) return prev;
              return {
                ...prev,
                pages: prev.pages.map((page, idx) => ({
                  ...page,
                  users: ctx.wasFollowing
                    ? idx === 0 && ctx.targetUser
                      ? prependUnique(page.users, ctx.targetUser)
                      : page.users
                    : removeById(page.users, userId),
                })),
              };
            },
          );
        }
      }
    },
    onSuccess: (_data, { userId }, ctx) => {
      if (ctx) confirmFollowGuard(userId, ctx.myId, ctx.seq);
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.following);
      markStale(soundCloudKeys.streamFeed);
      markStale(['soundcloud', 'library', 'streamFeed', 'infinite']);
      markStale(soundCloudKeys.user(userId));
      markStale(soundCloudKeys.followers(userId));
      if (myId) {
        markStale(soundCloudKeys.user(myId));
        markStale(soundCloudKeys.userFollowings(myId));
        markStale(['soundcloud', 'userFollowings', 'infinite', myId]);
      }
    },
  });
}

export function useCreateSoundCloudPlaylist() {
  return useMutation({
    mutationFn: ({
      title,
      sharing = 'private',
      trackIds = [],
    }: {
      title: string;
      sharing?: 'public' | 'private';
      trackIds?: string[];
      tempId?: string;
    }) => runSoundCloudWriteWithVerification('Create playlist', () => createSoundCloudPlaylist(title, sharing, trackIds)),
    onMutate: ({ title, sharing = 'private', trackIds = [], tempId: providedTempId }) => {
      const seq = nextSoundCloudMutationSeq();
      const myUser = currentSoundCloudUser();
      const myId = myUser.id;
      const tempId = providedTempId ?? createTempSoundCloudPlaylistId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.playlists,
        soundCloudKeys.libraryState,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const seen = new Set<string>();
      const uniqueIds: string[] = [];
      const tracks: SoundCloudTrack[] = [];
      for (const tid of trackIds) {
        if (!tid || seen.has(tid)) continue;
        seen.add(tid);
        uniqueIds.push(tid);
        const meta = findCachedSoundCloudTrack(tid);
        if (meta) tracks.push(meta);
      }
      const optimistic: SoundCloudPlaylist = {
        id: tempId,
        title: title.trim(),
        owner: myUser.name,
        ownerId: myId,
        artworkUrl: tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
        trackCount: uniqueIds.length,
        permalinkUrl: null,
        isAlbum: false,
        sharing,
        tracks,
        releaseDate: new Date().toISOString(),
      };

      registerPendingTempPlaylist(optimistic);
      queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(tempId), optimistic);
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, tempId, true),
      }));
      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
        prev ? upsertPlaylistEntry(prev, optimistic) : prev,
      );
      updateMyProfile((prev) => ({
        ...prev,
        playlists: prependUnique(prev.playlists, optimistic),
      }));

      return { seq, tempId, prefixes, optimistic };
    },
    onError: (err, _vars, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releasePendingTempPlaylist(ctx.tempId, false);
        invalidateQueries(ctx.prefixes);
        return;
      }
      releasePendingTempPlaylist(ctx.tempId, true);
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, ctx.tempId, false),
      }));
      removePlaylistAcrossLists(ctx.tempId);
      queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(ctx.tempId) });
    },
    onSuccess: (created, _vars, ctx) => {
      const myId = currentSoundCloudUserId();
      const seq = ctx?.seq ?? nextSoundCloudMutationSeq();
      const tempId = ctx?.tempId;
      const merged: SoundCloudPlaylist = ctx?.optimistic
        ? {
            ...ctx.optimistic,
            ...created,
            owner: created.owner ?? ctx.optimistic.owner,
            ownerId: created.ownerId ?? ctx.optimistic.ownerId,
            sharing: created.sharing ?? ctx.optimistic.sharing,
            artworkUrl: created.artworkUrl ?? ctx.optimistic.artworkUrl,
            tracks: created.tracks?.length ? created.tracks : ctx.optimistic.tracks,
            trackCount: created.trackCount || created.tracks?.length || ctx.optimistic.trackCount,
          }
        : created;
      if (tempId) {
        reconcileTempPlaylist(tempId, merged, seq);
      }
      rememberSoundCloudPlaylist(merged);
      queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(merged.id), merged);
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(
          tempId ? toggleListId(s.ownedPlaylistIds, tempId, false) : s.ownedPlaylistIds,
          merged.id,
          true,
        ),
      }));
      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) => {
        if (!prev) return prev;
        return tempId ? replacePlaylistId(prev, tempId, merged) : upsertPlaylistEntry(prev, merged);
      });
      updateMyProfile((prev) => ({
        ...prev,
        playlists: tempId ? replacePlaylistId(prev.playlists, tempId, merged) : prependUnique(prev.playlists, merged),
      }));
      if (tempId && tempId !== merged.id) {
        queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(tempId) });
      }
      markStale(soundCloudKeys.playlists);
      markStale(soundCloudKeys.libraryState);
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useUpdateSoundCloudPlaylistTracks() {
  return useMutation({
    mutationFn: ({
      playlistId,
      trackIds,
      addTrackIds,
      removeTrackId,
    }: {
      playlistId: string;
      trackIds?: string[];
      addTrackIds?: string[];
      removeTrackId?: string;
    }) => updateSoundCloudPlaylistTracks(playlistId, { trackIds, addTrackIds, removeTrackId }),
    onMutate: ({ playlistId, trackIds, addTrackIds, removeTrackId }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.playlist(playlistId),
        soundCloudKeys.playlists,
        soundCloudKeys.reposts,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevPlaylist = queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId));
      const summary = playlistMetaFor(playlistId);
      const prevTrackCount = prevPlaylist?.tracks?.length ?? summary?.trackCount ?? 0;
      const prevArtwork = prevPlaylist?.artworkUrl ?? summary?.artworkUrl ?? null;

      let addedEntries: Array<{ id: string; meta: SoundCloudTrack | null }> = [];
      let removedTrack: SoundCloudTrack | null = null;
      let removedIdx = -1;
      let uncachedDelta = 0;
      let prevOrder: string[] | undefined;

      if (prevPlaylist?.tracks) {
        let nextTracks = prevPlaylist.tracks;
        if (trackIds !== undefined) {
          prevOrder = prevPlaylist.tracks.map((t) => t.id);
          const byId = new Map(nextTracks.map((t) => [t.id, t]));
          nextTracks = trackIds.map((id) => byId.get(id)).filter((t): t is SoundCloudTrack => Boolean(t));
          updatePlaylistTracksGuard(playlistId, seq, { order: nextTracks.map((t) => t.id) });
        } else {
          if (addTrackIds?.length) {
            const existing = new Set(nextTracks.map((t) => t.id));
            const toAppend: SoundCloudTrack[] = [];
            for (const tid of addTrackIds) {
              if (!tid || existing.has(tid)) continue;
              existing.add(tid);
              const meta = findCachedSoundCloudTrack(tid);
              addedEntries.push({ id: tid, meta });
              if (meta) toAppend.push(meta);
            }
            if (toAppend.length > 0) nextTracks = [...nextTracks, ...toAppend];
          }
          if (removeTrackId) {
            removedIdx = nextTracks.findIndex((t) => t.id === removeTrackId);
            if (removedIdx >= 0) {
              removedTrack = nextTracks[removedIdx] ?? null;
              nextTracks = removeById(nextTracks, removeTrackId);
            }
          }
          if (addedEntries.length > 0 || removeTrackId) {
            updatePlaylistTracksGuard(playlistId, seq, {
              added: addedEntries,
              removed: removeTrackId ? [removeTrackId] : [],
              artworkHint: nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
            });
          }
        }
        if (nextTracks !== prevPlaylist.tracks) {
          const nextArtwork = nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? prevPlaylist.artworkUrl;
          const nextCount = trackIds !== undefined ? nextTracks.length : Math.max(0, nextTracks.length);
          queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), {
            ...prevPlaylist,
            tracks: nextTracks,
            trackCount: nextCount,
            artworkUrl: nextArtwork,
          });
          patchPlaylistAcrossLists(playlistId, (pl) => ({
            ...pl,
            trackCount: nextCount,
            artworkUrl: pl.artworkUrl ?? nextArtwork,
          }));
        }
      } else {
        // Detail is NOT cached: still apply optimistic count, artwork, and membership guard immediately!
        if (addTrackIds?.length) {
          const seen = new Set<string>();
          for (const tid of addTrackIds) {
            if (!tid || seen.has(tid)) continue;
            seen.add(tid);
            const meta = findCachedSoundCloudTrack(tid);
            addedEntries.push({ id: tid, meta });
          }
          uncachedDelta += addedEntries.length;
        }
        if (removeTrackId) {
          uncachedDelta -= 1;
        }
        const artworkHint = addedEntries.find((e) => e.meta?.artworkUrl)?.meta?.artworkUrl ?? null;
        if (addedEntries.length > 0 || removeTrackId) {
          updatePlaylistTracksGuard(playlistId, seq, {
            added: addedEntries,
            removed: removeTrackId ? [removeTrackId] : [],
            uncachedDelta,
            artworkHint,
          });
          patchPlaylistAcrossLists(playlistId, (pl) => ({
            ...pl,
            trackCount: Math.max(0, pl.trackCount + uncachedDelta),
            artworkUrl: pl.artworkUrl ?? artworkHint,
          }));
        }
      }

      return {
        seq,
        prefixes,
        hadDetail: Boolean(prevPlaylist?.tracks),
        addedIds: addedEntries.map((e) => e.id),
        removedTrack,
        removedIdx,
        removedId: removeTrackId,
        uncachedDelta,
        prevOrder,
        prevArtwork,
        prevTrackCount,
      };
    },
    onError: (err, { playlistId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releasePlaylistTracksGuard(playlistId, ctx.seq, {
          addedIds: ctx.addedIds,
          removedIds: ctx.removedId ? [ctx.removedId] : [],
          uncachedDeltaRevert: -ctx.uncachedDelta,
          clearOrder: ctx.prevOrder !== undefined,
        });
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releasePlaylistTracksGuard(playlistId, ctx.seq, {
        addedIds: ctx.addedIds,
        removedIds: ctx.removedId ? [ctx.removedId] : [],
        uncachedDeltaRevert: -ctx.uncachedDelta,
        clearOrder: ctx.prevOrder !== undefined,
      });

      if (ctx.hadDetail) {
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) => {
          if (!prev?.tracks) return prev;
          let nextTracks = prev.tracks;
          if (ctx.prevOrder && isLatest) {
            const byId = new Map(nextTracks.map((t) => [t.id, t]));
            const ordered = ctx.prevOrder.map((id) => byId.get(id)).filter((t): t is SoundCloudTrack => Boolean(t));
            const seen = new Set(ordered.map((t) => t.id));
            nextTracks = [...ordered, ...nextTracks.filter((t) => !seen.has(t.id))];
          } else {
            if (ctx.addedIds.length > 0) {
              const drop = new Set(ctx.addedIds);
              nextTracks = nextTracks.filter((t) => !drop.has(t.id));
            }
            if (ctx.removedTrack) {
              nextTracks =
                ctx.removedIdx >= 0
                  ? insertAtIndexUnique(nextTracks, ctx.removedTrack, ctx.removedIdx)
                  : [...nextTracks, ctx.removedTrack];
            }
          }
          const nextArtwork = nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? ctx.prevArtwork;
          patchPlaylistAcrossLists(playlistId, (pl) => ({
            ...pl,
            trackCount: nextTracks.length,
            artworkUrl: nextTracks.length > 0 ? (pl.artworkUrl ?? nextArtwork) : ctx.prevArtwork,
          }));
          return {
            ...prev,
            tracks: nextTracks,
            trackCount: nextTracks.length,
            artworkUrl: nextArtwork,
          };
        });
      } else if (ctx.uncachedDelta !== 0) {
        patchPlaylistAcrossLists(playlistId, (pl) => ({
          ...pl,
          trackCount: Math.max(0, pl.trackCount - ctx.uncachedDelta),
          artworkUrl: ctx.prevArtwork === null ? null : pl.artworkUrl,
        }));
      }
    },
    onSuccess: (updated, { playlistId }, ctx) => {
      if (ctx) confirmPlaylistTracksGuard(playlistId, ctx.seq);
      const myId = currentSoundCloudUserId();
      const prev = queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId));
      const merged: SoundCloudPlaylist = prev
        ? {
            ...prev,
            ...updated,
            owner: updated.owner ?? prev.owner,
            ownerId: updated.ownerId ?? prev.ownerId,
            sharing: updated.sharing ?? prev.sharing,
            artworkUrl: updated.artworkUrl ?? prev.artworkUrl,
            trackCount: updated.tracks?.length ?? updated.trackCount,
          }
        : updated;
      rememberSoundCloudPlaylist(merged);
      queryClient.setQueryData(soundCloudKeys.playlist(playlistId), merged);
      patchPlaylistAcrossLists(playlistId, (pl) => ({
        ...pl,
        trackCount: merged.trackCount,
        artworkUrl: merged.artworkUrl ?? pl.artworkUrl,
      }));
      markStale(soundCloudKeys.playlist(playlistId));
      markStale(soundCloudKeys.playlists);
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useRenameSoundCloudPlaylist() {
  return useMutation({
    mutationFn: ({
      playlistId,
      title,
      description,
      sharing,
    }: {
      playlistId: string;
      title: string;
      description?: string;
      sharing?: 'public' | 'private';
    }) => renameSoundCloudPlaylist(playlistId, title, description, sharing),
    onMutate: ({ playlistId, title, description, sharing }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.playlist(playlistId),
        soundCloudKeys.playlists,
        soundCloudKeys.reposts,
        soundCloudKeys.streamFeed,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prev = playlistMetaFor(playlistId);
      const prevFields = {
        title: prev?.title,
        description: prev?.description,
        sharing: prev?.sharing,
      };
      const patch = {
        title: title.trim(),
        ...(description !== undefined ? { description } : {}),
        ...(sharing !== undefined ? { sharing } : {}),
      };
      beginPlaylistMetaGuard(playlistId, patch, seq);

      queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (cur) =>
        cur ? { ...cur, ...patch } : cur,
      );
      patchPlaylistAcrossLists(playlistId, (pl) => ({ ...pl, ...patch }));
      return { seq, prefixes, prevFields };
    },
    onError: (err, { playlistId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releasePlaylistMetaGuard(playlistId, ctx.seq);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releasePlaylistMetaGuard(playlistId, ctx.seq);
      if (!isLatest) return;
      const revertPatch = {
        ...(ctx.prevFields.title !== undefined ? { title: ctx.prevFields.title } : {}),
        ...(ctx.prevFields.description !== undefined ? { description: ctx.prevFields.description } : {}),
        ...(ctx.prevFields.sharing !== undefined ? { sharing: ctx.prevFields.sharing } : {}),
      };
      queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (cur) =>
        cur ? { ...cur, ...revertPatch } : cur,
      );
      patchPlaylistAcrossLists(playlistId, (pl) => ({ ...pl, ...revertPatch }));
    },
    onSuccess: (updated, { playlistId, title, description, sharing }, ctx) => {
      if (ctx) confirmPlaylistMetaGuard(playlistId, ctx.seq);
      const myId = currentSoundCloudUserId();
      const nextTitle = updated.title || title;
      const nextDesc = updated.description !== undefined ? updated.description : description;
      const nextSharing = updated.sharing ?? sharing;
      const patch = {
        title: nextTitle,
        ...(nextDesc !== undefined ? { description: nextDesc } : {}),
        ...(nextSharing !== undefined ? { sharing: nextSharing } : {}),
      };
      queryClient.setQueryData(soundCloudKeys.playlist(playlistId), (prev: SoundCloudPlaylist | undefined) =>
        prev ? { ...prev, ...patch } : updated,
      );
      patchPlaylistAcrossLists(playlistId, (pl) => ({ ...pl, ...patch }));
      markStale(soundCloudKeys.playlist(playlistId));
      markStale(soundCloudKeys.playlists);
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useDeleteSoundCloudPlaylist() {
  return useMutation({
    mutationFn: ({ playlistId }: { playlistId: string }) => deleteSoundCloudPlaylist(playlistId),
    onMutate: ({ playlistId }) => {
      const seq = nextSoundCloudMutationSeq();
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.playlists,
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);

      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasOwned = (prevState?.ownedPlaylistIds ?? []).includes(playlistId);
      const wasLiked = (prevState?.likedPlaylistIds ?? []).includes(playlistId);
      const wasReposted = (prevState?.repostedPlaylistIds ?? []).includes(playlistId);
      const meta = playlistMetaFor(playlistId);
      const prevPlaylistsIdx =
        queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.findIndex((p) => p.id === playlistId) ?? -1;
      const prevRepostsIdx =
        queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.playlists?.findIndex((p) => p.id === playlistId) ?? -1;
      const prevProfile = myId ? queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(myId)) : undefined;
      const prevProfileIdx = prevProfile?.playlists?.findIndex((p) => p.id === playlistId) ?? -1;

      markDeletedPlaylistGuard(playlistId, seq, false);

      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, playlistId, false),
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, false),
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, false),
      }));
      removePlaylistAcrossLists(playlistId);
      return { seq, prefixes, wasOwned, wasLiked, wasReposted, meta, prevPlaylistsIdx, prevRepostsIdx, prevProfileIdx };
    },
    onError: (err, { playlistId }, ctx) => {
      if (!ctx) return;
      if (isTimeoutOrUnknownOutcomeError(err)) {
        releaseDeletedPlaylistGuard(playlistId, ctx.seq);
        invalidateQueries(ctx.prefixes);
        return;
      }
      const isLatest = releaseDeletedPlaylistGuard(playlistId, ctx.seq);
      if (!isLatest) return;
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, playlistId, ctx.wasOwned),
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, ctx.wasLiked),
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, ctx.wasReposted),
      }));
      if (ctx.meta) {
        const meta = ctx.meta;
        queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
          prev
            ? ctx.prevPlaylistsIdx >= 0
              ? insertAtIndexUnique(prev, meta, ctx.prevPlaylistsIdx)
              : upsertPlaylistEntry(prev, meta)
            : prev,
        );
        if (ctx.wasReposted) {
          updateRepostsCaches((page, isFirst) =>
            isFirst
              ? {
                  ...page,
                  playlists:
                    ctx.prevRepostsIdx >= 0
                      ? insertAtIndexUnique(page.playlists, meta, ctx.prevRepostsIdx)
                      : prependUnique(page.playlists, meta),
                }
              : page,
          );
        }
        updateMyProfile((prev) => ({
          ...prev,
          playlists:
            ctx.wasOwned
              ? ctx.prevProfileIdx >= 0
                ? insertAtIndexUnique(prev.playlists, meta, ctx.prevProfileIdx)
                : prependUnique(prev.playlists, meta)
              : prev.playlists,
          likedPlaylists: ctx.wasLiked ? prependUnique(prev.likedPlaylists, meta) : prev.likedPlaylists,
          repostedPlaylists: ctx.wasReposted ? prependUnique(prev.repostedPlaylists, meta) : prev.repostedPlaylists,
        }));
      }
    },
    onSuccess: (_data, { playlistId }, ctx) => {
      const myId = currentSoundCloudUserId();
      forgetSoundCloudPlaylistMeta(playlistId);
      if (ctx) confirmDeletedPlaylistGuard(playlistId, ctx.seq);
      else markDeletedPlaylistGuard(playlistId);
      removePlaylistAcrossLists(playlistId);
      queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(playlistId) });
      markStale(soundCloudKeys.playlists);
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
      markStale(soundCloudKeys.streamFeed);
      markStale(['soundcloud', 'library', 'streamFeed', 'infinite']);
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}
