import type {
  SoundCloudAuthState,
  SoundCloudCommentsResult,
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudSearchKind,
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
  getSoundCloudPlaylistMeta,
  getSoundCloudTrackMeta,
  isSoundCloudUrl,
  markSoundCloudPlaylistDeleted,
  postSoundCloudComment,
  rememberSoundCloudPlaylist,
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
    enabled: Boolean(id),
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
    enabled: available && Boolean(id),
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
    getNextPageParam: (lastPage) => lastPage.nextHref ?? undefined,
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
type QuerySnapshot = Array<[readonly unknown[], unknown]>;

function currentSoundCloudUserId(): string | null {
  return queryClient.getQueryData<SoundCloudAuthState>(['soundcloud', 'auth'])?.user?.id ?? null;
}

function snapshotQueries(prefixes: ReadonlyArray<readonly unknown[]>): QuerySnapshot {
  const out: QuerySnapshot = [];
  for (const queryKey of prefixes) {
    for (const [key, data] of queryClient.getQueriesData({ queryKey })) {
      out.push([key, data]);
    }
  }
  return out;
}

function restoreSnapshots(snapshot: QuerySnapshot | undefined): void {
  if (!snapshot) return;
  for (const [key, data] of snapshot) {
    queryClient.setQueryData(key, data);
  }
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
  return items.filter((x) => x.id !== id);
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

function patchPlaylistSummary(
  list: SoundCloudPlaylist[],
  playlistId: string,
  patch: (pl: SoundCloudPlaylist) => SoundCloudPlaylist,
): SoundCloudPlaylist[] {
  let changed = false;
  const next = list.map((pl) => {
    if (pl.id !== playlistId) return pl;
    changed = true;
    return patch(pl);
  });
  return changed ? next : list;
}

function updateMyProfile(updater: (prev: UserProfileData) => UserProfileData): void {
  const myId = currentSoundCloudUserId();
  if (!myId) return;
  queryClient.setQueryData<UserProfileData>(soundCloudKeys.user(myId), (prev) => (prev ? updater(prev) : prev));
}

function updateLikedTracksCaches(trackId: string, liked: boolean, trackMeta: SoundCloudTrack | null): void {
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'), (prev) => {
    if (!prev) return prev;
    const prevTracks = prev.tracks ?? [];
    const nextTracks = liked
      ? trackMeta
        ? prependUnique(prevTracks, trackMeta)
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
      const pages = prev.pages.map((page, idx) => {
        const currentTracks = page.tracks ?? [];
        const nextTracks = liked
          ? idx === 0 && trackMeta
            ? prependUnique(currentTracks, trackMeta)
            : currentTracks
          : removeById(currentTracks, trackId);
        if (nextTracks === currentTracks) return page;
        const delta = nextTracks.length - currentTracks.length;
        return {
          ...page,
          tracks: nextTracks,
          trackCount: Math.max(0, (page.trackCount ?? currentTracks.length) + delta),
          artworkUrl: idx === 0 ? (nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? page.artworkUrl) : page.artworkUrl,
        };
      });
      return { ...prev, pages };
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

function toggleListId(ids: string[], id: string, present: boolean): string[] {
  const set = new Set(ids);
  if (present) set.add(id);
  else set.delete(id);
  return [...set];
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
  return (
    queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId)) ??
    queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === playlistId) ??
    getSoundCloudPlaylistMeta(playlistId)
  );
}

function patchPlaylistAcrossLists(
  playlistId: string,
  patch: (pl: SoundCloudPlaylist) => SoundCloudPlaylist,
): void {
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
    prev ? patchPlaylistSummary(prev, playlistId, patch) : prev,
  );
  updateRepostsCaches((page) => ({
    ...page,
    playlists: patchPlaylistSummary(page.playlists, playlistId, patch),
  }));
  updateMyProfile((prev) => ({
    ...prev,
    playlists: patchPlaylistSummary(prev.playlists, playlistId, patch),
    likedPlaylists: patchPlaylistSummary(prev.likedPlaylists, playlistId, patch),
    repostedPlaylists: patchPlaylistSummary(prev.repostedPlaylists, playlistId, patch),
  }));
}

function removePlaylistAcrossLists(playlistId: string): void {
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
    prev ? removeById(prev, playlistId) : prev,
  );
  updateRepostsCaches((page) => ({
    ...page,
    playlists: removeById(page.playlists, playlistId),
  }));
  updateMyProfile((prev) => ({
    ...prev,
    playlists: removeById(prev.playlists, playlistId),
    likedPlaylists: removeById(prev.likedPlaylists, playlistId),
    repostedPlaylists: removeById(prev.repostedPlaylists, playlistId),
  }));
}

export function useSetSoundCloudTrackLike() {
  return useMutation({
    mutationFn: ({ trackId, liked }: { trackId: string; liked: boolean }) =>
      runSoundCloudWriteWithVerification('Like track', () => setSoundCloudTrackLike(trackId, liked)),
    onMutate: ({ trackId, liked }) => {
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.playlist('likes'),
        ['soundcloud', 'library', 'likedTracks'],
        soundCloudKeys.trackDetails(trackId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);
      const snapshots = snapshotQueries(prefixes);
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasLiked = (prevState?.likedTrackIds ?? []).includes(trackId);
      const trackMeta =
        queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId)) ??
        getSoundCloudTrackMeta(soundCloudTrackKey(trackId));

      mutateLibraryState((s) => ({
        ...s,
        likedTrackIds: toggleListId(s.likedTrackIds, trackId, liked),
      }));
      updateLikedTracksCaches(trackId, liked, trackMeta);

      if (wasLiked !== liked) {
        const delta = liked ? 1 : -1;
        queryClient.setQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId), (prev) =>
          prev && prev.likesCount != null
            ? { ...prev, likesCount: Math.max(0, prev.likesCount + delta) }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          user:
            prev.user.likesCount != null
              ? { ...prev.user, likesCount: Math.max(0, prev.user.likesCount + delta) }
              : prev.user,
          likes: liked
            ? trackMeta
              ? prependUnique(prev.likes, trackMeta)
              : prev.likes
            : removeById(prev.likes, trackId),
        }));
      }
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { trackId }) => {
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
    mutationFn: ({ trackId, reposted }: { trackId: string; reposted: boolean }) =>
      runSoundCloudWriteWithVerification('Repost track', () => setSoundCloudTrackRepost(trackId, reposted)),
    onMutate: ({ trackId, reposted }) => {
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        soundCloudKeys.trackDetails(trackId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);
      const snapshots = snapshotQueries(prefixes);
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasReposted = (prevState?.repostedTrackIds ?? []).includes(trackId);
      const trackMeta =
        queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId)) ??
        getSoundCloudTrackMeta(soundCloudTrackKey(trackId));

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

      if (wasReposted !== reposted) {
        const delta = reposted ? 1 : -1;
        queryClient.setQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(trackId), (prev) =>
          prev && prev.repostsCount != null
            ? { ...prev, repostsCount: Math.max(0, prev.repostsCount + delta) }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          reposts: reposted
            ? trackMeta
              ? prependUnique(prev.reposts, trackMeta)
              : prev.reposts
            : removeById(prev.reposts, trackId),
        }));
      }
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { trackId }) => {
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
      markStale(soundCloudKeys.trackDetails(trackId));
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}

export function useSetSoundCloudPlaylistLike() {
  return useMutation({
    mutationFn: ({ playlistId, liked }: { playlistId: string; liked: boolean }) =>
      runSoundCloudWriteWithVerification('Like playlist', () => setSoundCloudPlaylistLike(playlistId, liked)),
    onMutate: ({ playlistId, liked }) => {
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.playlists,
        soundCloudKeys.playlist(playlistId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);
      const snapshots = snapshotQueries(prefixes);
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasLiked = (prevState?.likedPlaylistIds ?? []).includes(playlistId);
      const isOwned = (prevState?.ownedPlaylistIds ?? []).includes(playlistId);
      const meta = playlistMetaFor(playlistId);

      mutateLibraryState((s) => ({
        ...s,
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, liked),
      }));

      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) => {
        if (!prev) return prev;
        if (liked) return meta ? upsertPlaylistEntry(prev, meta) : prev;
        return isOwned ? prev : removeById(prev, playlistId);
      });

      if (wasLiked !== liked) {
        const delta = liked ? 1 : -1;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev && prev.likesCount != null
            ? { ...prev, likesCount: Math.max(0, prev.likesCount + delta) }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          likedPlaylists: liked
            ? meta
              ? prependUnique(prev.likedPlaylists, meta)
              : prev.likedPlaylists
            : removeById(prev.likedPlaylists, playlistId),
        }));
      }
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { playlistId }) => {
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
    mutationFn: ({ playlistId, reposted }: { playlistId: string; reposted: boolean }) =>
      runSoundCloudWriteWithVerification('Repost playlist', () => setSoundCloudPlaylistRepost(playlistId, reposted)),
    onMutate: ({ playlistId, reposted }) => {
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        soundCloudKeys.playlist(playlistId),
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);
      const snapshots = snapshotQueries(prefixes);
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasReposted = (prevState?.repostedPlaylistIds ?? []).includes(playlistId);
      const meta = playlistMetaFor(playlistId);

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

      if (wasReposted !== reposted) {
        const delta = reposted ? 1 : -1;
        queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), (prev) =>
          prev && prev.repostsCount != null
            ? { ...prev, repostsCount: Math.max(0, prev.repostsCount + delta) }
            : prev,
        );
        updateMyProfile((prev) => ({
          ...prev,
          repostedPlaylists: reposted
            ? meta
              ? prependUnique(prev.repostedPlaylists, meta)
              : prev.repostedPlaylists
            : removeById(prev.repostedPlaylists, playlistId),
        }));
      }
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { playlistId }) => {
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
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
      const snapshots = snapshotQueries(prefixes);
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasFollowing = (prevState?.followingIds ?? []).includes(userId);
      mutateLibraryState((s) => ({
        ...s,
        followingIds: toggleListId(s.followingIds, userId, following),
      }));
      const targetUser = queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(userId))?.user ?? null;
      if (wasFollowing !== following) {
        const delta = following ? 1 : -1;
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
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { userId }) => {
      const myId = currentSoundCloudUserId();
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.following);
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
    }) => runSoundCloudWriteWithVerification('Create playlist', () => createSoundCloudPlaylist(title, sharing, trackIds)),
    onSuccess: (created) => {
      const myId = currentSoundCloudUserId();
      rememberSoundCloudPlaylist(created);
      queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(created.id), created);
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, created.id, true),
      }));
      queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, (prev) =>
        prev ? upsertPlaylistEntry(prev, created) : prev,
      );
      updateMyProfile((prev) => ({
        ...prev,
        playlists: prependUnique(prev.playlists, created),
      }));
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
      const myId = currentSoundCloudUserId();
      const snapshots = snapshotQueries([
        soundCloudKeys.playlist(playlistId),
        soundCloudKeys.playlists,
        soundCloudKeys.reposts,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ]);
      const prevPlaylist = queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId));
      if (prevPlaylist?.tracks) {
        let nextTracks = prevPlaylist.tracks;
        if (trackIds !== undefined) {
          const byId = new Map(nextTracks.map((t) => [t.id, t]));
          nextTracks = trackIds.map((id) => byId.get(id)).filter((t): t is SoundCloudTrack => Boolean(t));
        } else {
          if (addTrackIds?.length) {
            const existing = new Set(nextTracks.map((t) => t.id));
            const toAppend: SoundCloudTrack[] = [];
            for (const tid of addTrackIds) {
              if (existing.has(tid)) continue;
              const meta = getSoundCloudTrackMeta(soundCloudTrackKey(tid));
              if (meta) {
                existing.add(tid);
                toAppend.push(meta);
              }
            }
            if (toAppend.length > 0) nextTracks = [...nextTracks, ...toAppend];
          }
          if (removeTrackId) {
            nextTracks = removeById(nextTracks, removeTrackId);
          }
        }
        if (nextTracks !== prevPlaylist.tracks) {
          const nextArtwork = nextTracks.find((t) => t.artworkUrl)?.artworkUrl ?? prevPlaylist.artworkUrl;
          queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(playlistId), {
            ...prevPlaylist,
            tracks: nextTracks,
            trackCount: nextTracks.length,
            artworkUrl: nextArtwork,
          });
          patchPlaylistAcrossLists(playlistId, (pl) => ({
            ...pl,
            trackCount: nextTracks.length,
            artworkUrl: pl.artworkUrl ?? nextArtwork,
          }));
        }
      }
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => {
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (updated, { playlistId }) => {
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
    onSuccess: (updated, { playlistId, title, description, sharing }) => {
      const myId = currentSoundCloudUserId();
      const nextTitle = updated.title || title;
      const nextDesc = updated.description !== undefined ? updated.description : description;
      const nextSharing = updated.sharing ?? sharing;
      queryClient.setQueryData(soundCloudKeys.playlist(playlistId), (prev: SoundCloudPlaylist | undefined) =>
        prev
          ? {
              ...prev,
              title: nextTitle,
              ...(nextDesc !== undefined ? { description: nextDesc } : {}),
              ...(nextSharing !== undefined ? { sharing: nextSharing } : {}),
            }
          : updated,
      );
      patchPlaylistAcrossLists(playlistId, (pl) => ({
        ...pl,
        title: nextTitle,
        ...(nextDesc !== undefined ? { description: nextDesc } : {}),
        ...(nextSharing !== undefined ? { sharing: nextSharing } : {}),
      }));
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
      const myId = currentSoundCloudUserId();
      const prefixes: ReadonlyArray<readonly unknown[]> = [
        soundCloudKeys.playlists,
        soundCloudKeys.libraryState,
        soundCloudKeys.reposts,
        ...(myId ? [soundCloudKeys.user(myId)] : []),
      ];
      cancelQueries(prefixes);
      const snapshots = snapshotQueries(prefixes);
      mutateLibraryState((s) => ({
        ...s,
        ownedPlaylistIds: toggleListId(s.ownedPlaylistIds, playlistId, false),
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, false),
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, false),
      }));
      removePlaylistAcrossLists(playlistId);
      return { snapshots, prefixes };
    },
    onError: (err, _vars, ctx) => {
      if (isTimeoutOrUnknownOutcomeError(err)) {
        if (ctx?.prefixes) invalidateQueries(ctx.prefixes);
        return;
      }
      restoreSnapshots(ctx?.snapshots);
    },
    onSuccess: (_data, { playlistId }) => {
      const myId = currentSoundCloudUserId();
      markSoundCloudPlaylistDeleted(playlistId);
      removePlaylistAcrossLists(playlistId);
      queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(playlistId) });
      markStale(soundCloudKeys.playlists);
      markStale(soundCloudKeys.libraryState);
      markStale(soundCloudKeys.reposts);
      if (myId) markStale(soundCloudKeys.user(myId));
    },
  });
}
