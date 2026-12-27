import type { SoundCloudCommentsResult, SoundCloudLibraryState, SoundCloudPlaylist, SoundCloudSearchKind } from '@bitchord/shared/bridge';
import { queryOptions, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useSoundCloudAvailable, useSoundCloudSignedIn } from '@/extension/useSoundCloudAuth';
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
  fetchSoundCloudUserFollowings,
  fetchSoundCloudWaveform,
  isSoundCloudUrl,
  postSoundCloudComment,
  renameSoundCloudPlaylist,
  resolveSoundCloudUrl,
  searchSoundCloud,
  setSoundCloudFollow,
  setSoundCloudPlaylistLike,
  setSoundCloudPlaylistRepost,
  setSoundCloudTrackLike,
  setSoundCloudTrackRepost,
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

export function useSoundCloudSelections() {
  const available = useSoundCloudAvailable();
  return useQuery({
    queryKey: soundCloudKeys.selections,
    queryFn: fetchSoundCloudSelections,
    enabled: available,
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

// Match Android's Semaphore(4) so browsing the category grid never bursts SoundCloud.
const MAX_CONCURRENT_ARTWORK = 4;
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
  return useQuery({
    queryKey: soundCloudKeys.history,
    queryFn: () => fetchSoundCloudHistory(50),
    enabled: signedIn && enabled,
    staleTime: 2 * 60_000,
  });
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
      queryClient.setQueryData<SoundCloudCommentsResult>(soundCloudKeys.comments(trackId, 60), (prev) =>
        prev
          ? { ...prev, comments: [created, ...prev.comments.filter((c) => c.id !== created.id)] }
          : { comments: [created], nextHref: null },
      );
    },
  });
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

export function useSetSoundCloudTrackLike() {
  return useMutation({
    mutationFn: ({ trackId, liked }: { trackId: string; liked: boolean }) => setSoundCloudTrackLike(trackId, liked),
    onMutate: ({ trackId, liked }) => ({
      previous: mutateLibraryState((s) => ({
        ...s,
        likedTrackIds: toggleListId(s.likedTrackIds, trackId, liked),
      })),
    }),
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(soundCloudKeys.libraryState, ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlist('likes') });
      void queryClient.invalidateQueries({ queryKey: ['soundcloud', 'library', 'likedTracks'] });
    },
  });
}

export function useSetSoundCloudTrackRepost() {
  return useMutation({
    mutationFn: ({ trackId, reposted }: { trackId: string; reposted: boolean }) =>
      setSoundCloudTrackRepost(trackId, reposted),
    onMutate: ({ trackId, reposted }) => ({
      previous: mutateLibraryState((s) => ({
        ...s,
        repostedTrackIds: toggleListId(s.repostedTrackIds, trackId, reposted),
      })),
    }),
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(soundCloudKeys.libraryState, ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.reposts });
    },
  });
}

export function useSetSoundCloudPlaylistLike() {
  return useMutation({
    mutationFn: ({ playlistId, liked }: { playlistId: string; liked: boolean }) =>
      setSoundCloudPlaylistLike(playlistId, liked),
    onMutate: ({ playlistId, liked }) => ({
      previous: mutateLibraryState((s) => ({
        ...s,
        likedPlaylistIds: toggleListId(s.likedPlaylistIds, playlistId, liked),
      })),
    }),
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(soundCloudKeys.libraryState, ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlists });
    },
  });
}

export function useSetSoundCloudPlaylistRepost() {
  return useMutation({
    mutationFn: ({ playlistId, reposted }: { playlistId: string; reposted: boolean }) =>
      setSoundCloudPlaylistRepost(playlistId, reposted),
    onMutate: ({ playlistId, reposted }) => ({
      previous: mutateLibraryState((s) => ({
        ...s,
        repostedPlaylistIds: toggleListId(s.repostedPlaylistIds, playlistId, reposted),
      })),
    }),
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(soundCloudKeys.libraryState, ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.reposts });
    },
  });
}

export function useSetSoundCloudFollow() {
  return useMutation({
    mutationFn: ({ userId, following }: { userId: string; following: boolean }) =>
      setSoundCloudFollow(userId, following),
    onMutate: ({ userId, following }) => {
      const prevState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
      const wasFollowing = (prevState?.followingIds ?? []).includes(userId);
      const previous = mutateLibraryState((s) => ({
        ...s,
        followingIds: toggleListId(s.followingIds, userId, following),
      }));
      type UserProfileData = Awaited<ReturnType<typeof fetchSoundCloudUser>>;
      const prevUser = queryClient.getQueryData<UserProfileData>(soundCloudKeys.user(userId));
      if (prevUser && wasFollowing !== following) {
        const currentCount = prevUser.user.followersCount;
        if (currentCount != null) {
          queryClient.setQueryData<UserProfileData>(soundCloudKeys.user(userId), {
            ...prevUser,
            user: {
              ...prevUser.user,
              followersCount: Math.max(0, currentCount + (following ? 1 : -1)),
            },
          });
        }
      }
      return { previous, prevUser };
    },
    onError: (_err, { userId }, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(soundCloudKeys.libraryState, ctx.previous);
      if (ctx?.prevUser) queryClient.setQueryData(soundCloudKeys.user(userId), ctx.prevUser);
    },
    onSettled: (_data, _err, { userId }) => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.following });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.user(userId) });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.followers(userId) });
    },
  });
}

export function useCreateSoundCloudPlaylist() {
  return useMutation({
    mutationFn: ({
      title,
      sharing = 'public',
      trackIds = [],
    }: {
      title: string;
      sharing?: 'public' | 'private';
      trackIds?: string[];
    }) => createSoundCloudPlaylist(title, sharing, trackIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlists });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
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
    onSuccess: (updated, { playlistId }) => {
      queryClient.setQueryData(soundCloudKeys.playlist(playlistId), (prev: SoundCloudPlaylist | undefined) => {
        if (!prev) return updated;
        return {
          ...prev,
          ...updated,
          owner: updated.owner ?? prev.owner,
          ownerId: updated.ownerId ?? prev.ownerId,
          sharing: updated.sharing ?? prev.sharing,
          artworkUrl: updated.artworkUrl ?? prev.artworkUrl,
        };
      });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlist(playlistId) });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlists });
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
    onSuccess: (updated, { playlistId }) => {
      queryClient.setQueryData(soundCloudKeys.playlist(playlistId), (prev: SoundCloudPlaylist | undefined) =>
        prev
          ? {
              ...prev,
              title: updated.title,
              description: updated.description,
              sharing: updated.sharing,
            }
          : updated,
      );
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlist(playlistId) });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlists });
    },
  });
}

export function useDeleteSoundCloudPlaylist() {
  return useMutation({
    mutationFn: ({ playlistId }: { playlistId: string }) => deleteSoundCloudPlaylist(playlistId),
    onSuccess: (_data, { playlistId }) => {
      queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(playlistId) });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.playlists });
      void queryClient.invalidateQueries({ queryKey: soundCloudKeys.libraryState });
    },
  });
}
