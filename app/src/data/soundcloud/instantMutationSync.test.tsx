// @vitest-environment happy-dom
import type {
  DetectedExtension,
  SoundCloudChartsResult,
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudSearchResults,
  SoundCloudSelection,
  SoundCloudStreamFeedResult,
  SoundCloudTrack,
  SoundCloudUser,
} from '@bitchord/shared/bridge';
import { QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaylistChoices } from '@/components/music/TrackMenu';
import { TrackList } from '@/components/music/TrackList';
import {
  fetchSoundCloudLibraryState,
  fetchSoundCloudPlaylist,
  fetchSoundCloudPlaylists,
  fetchSoundCloudReposts,
  fetchSoundCloudStreamFeed,
  fetchSoundCloudTrackDetails,
  fetchSoundCloudUser,
  rememberSoundCloudPlaylist,
  rememberSoundCloudTrack,
  resetSoundCloudAccountCaches,
  soundCloudTrackKey,
  soundCloudTrackToTrack,
} from './api';
import { clearSoundCloudMutationGuards, isTempSoundCloudPlaylistId, isTrackGuardedInPlaylist } from './mutationGuards';
import {
  soundCloudKeys,
  useCreateSoundCloudPlaylist,
  useDeleteSoundCloudPlaylist,
  useRenameSoundCloudPlaylist,
  useSetSoundCloudFollow,
  useSetSoundCloudPlaylistLike,
  useSetSoundCloudPlaylistRepost,
  useSetSoundCloudTrackLike,
  useSetSoundCloudTrackRepost,
  useUpdateSoundCloudPlaylistTracks,
} from './queries';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import { useToast } from '@/state/toast';
import SoundCloudPlaylistPage from '@/pages/SoundCloudPlaylistPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ME: SoundCloudUser = {
  id: '10',
  name: 'Mahan',
  handle: 'mahan',
  avatarUrl: null,
  followersCount: 12,
  followingsCount: 5,
  trackCount: 2,
  likesCount: 1,
  description: null,
  permalinkUrl: 'https://soundcloud.com/mahan',
};

const ARTIST_2: SoundCloudUser = {
  id: '20',
  name: 'Artist Two',
  handle: 'artist-two',
  avatarUrl: null,
  followersCount: 50,
  followingsCount: 10,
  trackCount: 8,
  likesCount: 4,
  description: null,
  permalinkUrl: 'https://soundcloud.com/artist-two',
};

const TRACK_A: SoundCloudTrack = {
  id: '101',
  title: 'Alpha',
  artist: 'Artist Two',
  artistId: '20',
  artistAvatarUrl: null,
  artworkUrl: 'https://i1.sndcdn.com/artworks-alpha-t500x500.jpg',
  durationSec: 180,
  permalinkUrl: 'https://soundcloud.com/artist-two/alpha',
  genre: 'Electronic',
  playbackCount: 500,
  snipped: false,
  likesCount: 10,
  repostsCount: 3,
};

const TRACK_B: SoundCloudTrack = {
  ...TRACK_A,
  id: '102',
  title: 'Beta',
  artworkUrl: 'https://i1.sndcdn.com/artworks-beta-t500x500.jpg',
  likesCount: 4,
  repostsCount: 1,
};

const TRACK_C: SoundCloudTrack = {
  ...TRACK_A,
  id: '103',
  title: 'Gamma',
  artworkUrl: 'https://i1.sndcdn.com/artworks-gamma-t500x500.jpg',
  likesCount: 20,
  repostsCount: 6,
};

const OWNED_PL: SoundCloudPlaylist = {
  id: '701',
  title: 'My Mix',
  description: 'Original desc',
  owner: ME.name,
  ownerId: ME.id,
  artworkUrl: null,
  trackCount: 1,
  permalinkUrl: 'https://soundcloud.com/mahan/sets/my-mix',
  isAlbum: false,
  sharing: 'public',
  likesCount: 2,
  repostsCount: 1,
  tracks: [TRACK_A],
};

const ALBUM_1: SoundCloudPlaylist = {
  id: '801',
  title: 'Signal Album',
  owner: ARTIST_2.name,
  ownerId: ARTIST_2.id,
  artworkUrl: 'https://i1.sndcdn.com/artworks-album1-t500x500.jpg',
  trackCount: 2,
  permalinkUrl: 'https://soundcloud.com/artist-two/sets/signal',
  isAlbum: true,
  sharing: 'public',
  likesCount: 7,
  repostsCount: 3,
  tracks: [TRACK_A, TRACK_B],
};

let activeRoots: Array<{ root: Root; el: HTMLDivElement }> = [];

function renderHook<T>(useHook: () => T): { result: { current: T } } {
  const result = { current: undefined as T };
  function Probe() {
    result.current = useHook();
    return null;
  }
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  act(() => {
    root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe)));
  });
  activeRoots.push({ root, el });
  return { result };
}

function seed(mockCall: ReturnType<typeof vi.fn>) {
  clearSoundCloudMutationGuards();
  resetSoundCloudAccountCaches(false);
  queryClient.clear();
  useToast.getState().dismiss();

  const ext: DetectedExtension = {
    info: { version: '1.0.0', protocol: 1, browser: 'chromium', capabilities: ['soundcloud'] },
    bridge: { call: mockCall, subscribe: () => () => {} } as unknown as DetectedExtension['bridge'],
  };
  queryClient.setQueryData(extensionQueryKey, ext);
  queryClient.setQueryData(soundCloudAuthQueryKey, {
    browserSignedIn: true,
    connected: true,
    signedIn: true,
    user: { id: ME.id, name: ME.name, handle: ME.handle, avatarUrl: null },
    problem: null,
  });
  queryClient.setQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState, {
    likedTrackIds: [TRACK_A.id],
    repostedTrackIds: [TRACK_A.id],
    likedPlaylistIds: [],
    repostedPlaylistIds: [],
    followingIds: [],
    ownedPlaylistIds: [OWNED_PL.id],
  });
  queryClient.setQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_A.id), TRACK_A);
  queryClient.setQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_B.id), TRACK_B);
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'), {
    id: 'likes',
    title: 'Liked Tracks',
    owner: ME.name,
    ownerId: ME.id,
    artworkUrl: null,
    trackCount: 1,
    permalinkUrl: 'https://soundcloud.com/you/likes',
    isAlbum: false,
    tracks: [TRACK_A],
  });
  queryClient.setQueryData<InfiniteData<SoundCloudPlaylist>>(soundCloudKeys.likedTracksInfinite(50), {
    pageParams: [null],
    pages: [
      {
        id: 'likes',
        title: 'Liked Tracks',
        owner: ME.name,
        ownerId: ME.id,
        artworkUrl: null,
        trackCount: 1,
        permalinkUrl: 'https://soundcloud.com/you/likes',
        isAlbum: false,
        tracks: [TRACK_A],
        nextHref: null,
      },
    ],
  });
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, [
    { id: 'likes', title: 'Liked Tracks', owner: ME.name, ownerId: ME.id, artworkUrl: null, trackCount: 1, permalinkUrl: null, isAlbum: false },
    OWNED_PL,
  ]);
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id), OWNED_PL);
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id), ALBUM_1);
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts, {
    tracks: [TRACK_A],
    playlists: [],
    nextHref: null,
  });
  queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.repostsInfinite(35), {
    pageParams: [null],
    pages: [{ tracks: [TRACK_A], playlists: [], nextHref: null }],
  });
  const streamPage: SoundCloudStreamFeedResult = {
    tracks: [TRACK_A],
    playlists: [OWNED_PL],
    trackActivity: {
      [TRACK_A.id]: {
        kind: 'upload',
        by: ARTIST_2.name,
        byId: ARTIST_2.id,
        byActors: [{ id: ME.id, name: ME.name }],
        byList: [ME.name],
        at: '2026-12-30T10:00:00Z',
      },
    },
    playlistActivity: {
      [OWNED_PL.id]: {
        kind: 'upload',
        by: ME.name,
        byId: ME.id,
        at: '2026-12-29T10:00:00Z',
      },
    },
    nextHref: null,
  };
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed, streamPage);
  queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35), {
    pageParams: [null],
    pages: [streamPage],
  });
  queryClient.setQueryData<SoundCloudSearchResults>(soundCloudKeys.search('alpha', 'all', 0), {
    tracks: [TRACK_A, TRACK_B, TRACK_C],
    albums: [ALBUM_1],
    playlists: [OWNED_PL],
    users: [ARTIST_2],
  });
  queryClient.setQueryData<SoundCloudChartsResult>(soundCloudKeys.charts('top', 'soundcloud:genres:all-music', 30), {
    tracks: [TRACK_A, TRACK_B],
    nextOffset: null,
  });
  queryClient.setQueryData<SoundCloudTrack[]>(soundCloudKeys.related(TRACK_A.id), [TRACK_B, TRACK_C]);
  queryClient.setQueryData<SoundCloudSelection[]>(soundCloudKeys.selections, [
    { id: 's1', title: 'Featured', description: null, playlists: [OWNED_PL, ALBUM_1] },
  ]);
  queryClient.setQueryData(soundCloudKeys.user(ME.id), {
    user: ME,
    tracks: [],
    topTracks: [],
    playlists: [OWNED_PL],
    likes: [TRACK_A],
    likedPlaylists: [],
    reposts: [TRACK_A],
    repostedPlaylists: [],
  });
  queryClient.setQueryData(soundCloudKeys.user(ARTIST_2.id), {
    user: ARTIST_2,
    tracks: [TRACK_A, TRACK_B],
    topTracks: [TRACK_A],
    playlists: [ALBUM_1],
    likes: [],
    likedPlaylists: [],
    reposts: [],
    repostedPlaylists: [],
  });
  rememberSoundCloudTrack(TRACK_A);
  rememberSoundCloudTrack(TRACK_B);
  rememberSoundCloudPlaylist(OWNED_PL);
  rememberSoundCloudPlaylist(ALBUM_1);
}

describe('Instant SoundCloud mutation sync', () => {
  const mockCall = vi.fn();

  beforeEach(() => {
    mockCall.mockReset();
    seed(mockCall);
  });

  afterEach(() => {
    for (const { root, el } of activeRoots) {
      act(() => root.unmount());
      el.remove();
    }
    activeRoots = [];
    clearSoundCloudMutationGuards();
  });

  it('Create playlist: applies temp playlist immediately while pending, reconciles temp->real without duplicates, and resists stale refetch', async () => {
    const createDeferredRef = createDeferred<SoundCloudPlaylist>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.createPlaylist') return createDeferredRef.promise;
      if (method === 'soundcloud.playlists') {
        // Stale server replica omitting the newly created playlist!
        return [OWNED_PL];
      }
      if (method === 'soundcloud.libraryState') {
        return {
          likedTrackIds: [TRACK_A.id],
          repostedTrackIds: [TRACK_A.id],
          likedPlaylistIds: [],
          repostedPlaylistIds: [],
          followingIds: [],
          ownedPlaylistIds: [OWNED_PL.id],
        };
      }
      return {};
    });

    const { result } = renderHook(() => useCreateSoundCloudPlaylist());
    const tempId = 'temp-sc-pl-test-1';

    let pendingPromise!: Promise<SoundCloudPlaylist>;
    act(() => {
      pendingPromise = result.current.mutateAsync({
        title: 'Midnight Drive',
        sharing: 'private',
        trackIds: [TRACK_B.id],
        tempId,
      });
    });

    // BEFORE network resolves: temp playlist exists across EVERY surface!
    const pendingList = queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)!;
    expect(pendingList.map((p) => p.id)).toEqual(['likes', tempId, OWNED_PL.id]);
    expect(pendingList[1]?.title).toBe('Midnight Drive');
    expect(pendingList[1]?.trackCount).toBe(1);
    expect(pendingList[1]?.artworkUrl).toBe(TRACK_B.artworkUrl);
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.ownedPlaylistIds).toContain(tempId);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(tempId))?.title).toBe('Midnight Drive');
    const pendingProfile = queryClient.getQueryData<{ playlists: SoundCloudPlaylist[] }>(soundCloudKeys.user(ME.id))!;
    expect(pendingProfile.playlists.map((p) => p.id)).toEqual([tempId, OWNED_PL.id]);

    // Mount SoundCloudPlaylistPage on tempId: must NOT call network fetch for tempId!
    const pageEl = document.createElement('div');
    document.body.appendChild(pageEl);
    const pageRoot = createRoot(pageEl);
    activeRoots.push({ root: pageRoot, el: pageEl });
    await act(async () => {
      pageRoot.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/soundcloud/playlist/${tempId}`]}>
            <Routes>
              <Route path="/soundcloud/playlist/:id" element={<SoundCloudPlaylistPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(mockCall).not.toHaveBeenCalledWith('soundcloud.playlist', expect.anything(), expect.anything());
    expect(pageEl.textContent).toContain('Midnight Drive');

    // Resolve server create -> real ID 999
    const serverCreated: SoundCloudPlaylist = {
      id: '999',
      title: 'Midnight Drive',
      owner: ME.name,
      ownerId: ME.id,
      artworkUrl: null,
      trackCount: 1,
      permalinkUrl: 'https://soundcloud.com/mahan/sets/midnight-drive',
      isAlbum: false,
      sharing: 'private',
      tracks: [TRACK_B],
    };
    await act(async () => {
      createDeferredRef.resolve(serverCreated);
      await pendingPromise;
    });

    // Reconciled temp->real with zero duplicates and preserved position
    const reconciledList = queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)!;
    expect(reconciledList.map((p) => p.id)).toEqual(['likes', '999', OWNED_PL.id]);
    expect(reconciledList.some((p) => isTempSoundCloudPlaylistId(p.id))).toBe(false);
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.ownedPlaylistIds).toContain('999');
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.ownedPlaylistIds).not.toContain(tempId);

    // Stale refetch omitting 999 must NOT drop it!
    const refetchedPlaylists = await fetchSoundCloudPlaylists();
    expect(refetchedPlaylists.map((p) => p.id)).toContain('999');
    const refetchedLib = await fetchSoundCloudLibraryState(false);
    expect(refetchedLib.ownedPlaylistIds).toContain('999');
  });

  it('Rename/edit playlist: updates instantly across all caches while pending, resists stale refetch, and rolls back precisely on failure', async () => {
    const renameDef = createDeferred<SoundCloudPlaylist>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.renamePlaylist') return renameDef.promise;
      if (method === 'soundcloud.playlists') return [OWNED_PL];
      if (method === 'soundcloud.playlist') return OWNED_PL;
      return {};
    });

    const { result } = renderHook(() => useRenameSoundCloudPlaylist());
    let pendingPromise!: Promise<SoundCloudPlaylist>;
    act(() => {
      pendingPromise = result.current.mutateAsync({
        playlistId: OWNED_PL.id,
        title: 'Renamed Mix',
        description: 'Fresh desc',
        sharing: 'private',
      });
    });

    // BEFORE network resolves:
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.title).toBe('Renamed Mix');
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.description).toBe('Fresh desc');
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.sharing).toBe('private');
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === OWNED_PL.id)?.title).toBe('Renamed Mix');
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)?.playlists[0]?.title).toBe('Renamed Mix');
    expect(queryClient.getQueryData<SoundCloudSelection[]>(soundCloudKeys.selections)?.[0]?.playlists[0]?.title).toBe('Renamed Mix');
    expect(queryClient.getQueryData<SoundCloudSearchResults>(soundCloudKeys.search('alpha', 'all', 0))?.playlists[0]?.title).toBe('Renamed Mix');

    // Confirm success and verify stale refetch cannot revert title
    await act(async () => {
      renameDef.resolve({ ...OWNED_PL, title: 'Renamed Mix', description: 'Fresh desc', sharing: 'private' });
      await pendingPromise;
    });
    const staleDetail = await fetchSoundCloudPlaylist(OWNED_PL.id);
    expect(staleDetail.title).toBe('Renamed Mix');
    expect(staleDetail.sharing).toBe('private');
    const staleList = await fetchSoundCloudPlaylists();
    expect(staleList.find((p) => p.id === OWNED_PL.id)?.title).toBe('Renamed Mix');

    // Failure rolls back precisely
    const failDef = createDeferred<SoundCloudPlaylist>();
    mockCall.mockImplementationOnce(() => failDef.promise);
    let failPromise!: Promise<SoundCloudPlaylist>;
    act(() => {
      failPromise = result.current.mutateAsync({ playlistId: OWNED_PL.id, title: 'Broken Title', sharing: 'public' });
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.title).toBe('Broken Title');
    await act(async () => {
      failDef.reject(new Error('SoundCloud API HTTP 500'));
      await expect(failPromise).rejects.toThrow('HTTP 500');
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.title).toBe('Renamed Mix');
  });

  it('Repost/unrepost track & playlist: updates streamFeed/streamFeedInfinite, reposts, counts, and resists stale refetch', async () => {
    const repostTrackDef = createDeferred<{ ok: boolean }>();
    const repostPlDef = createDeferred<{ ok: boolean }>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.setTrackRepost') return repostTrackDef.promise;
      if (method === 'soundcloud.setPlaylistRepost') return repostPlDef.promise;
      if (method === 'soundcloud.streamFeed') {
        return { tracks: [TRACK_A], playlists: [OWNED_PL], trackActivity: {}, playlistActivity: {}, nextHref: null };
      }
      if (method === 'soundcloud.reposts') {
        return { tracks: [TRACK_A], playlists: [], nextHref: null };
      }
      return { ok: true };
    });

    const trackRepost = renderHook(() => useSetSoundCloudTrackRepost());
    const plRepost = renderHook(() => useSetSoundCloudPlaylistRepost());

    let p1!: Promise<{ ok: boolean }>;
    let p2!: Promise<{ ok: boolean }>;
    act(() => {
      p1 = trackRepost.result.current.mutateAsync({ trackId: TRACK_B.id, reposted: true });
      p2 = plRepost.result.current.mutateAsync({ playlistId: ALBUM_1.id, reposted: true });
    });

    // BEFORE network resolves: streamFeed + streamFeedInfinite updated immediately!
    const stream = queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)!;
    expect(stream.tracks.map((t) => t.id)).toEqual([TRACK_B.id, TRACK_A.id]);
    expect(stream.trackActivity?.[TRACK_B.id]?.kind).toBe('repost');
    expect(stream.playlists.map((p) => p.id)).toEqual([ALBUM_1.id, OWNED_PL.id]);
    expect(
      queryClient.getQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35))?.pages[0]?.tracks.map((t) => t.id),
    ).toEqual([TRACK_B.id, TRACK_A.id]);
    // Embedded repostsCount incremented across search, charts, related, trackDetails!
    expect(queryClient.getQueryData<SoundCloudSearchResults>(soundCloudKeys.search('alpha', 'all', 0))?.tracks.find((t) => t.id === TRACK_B.id)?.repostsCount).toBe(2);
    expect(queryClient.getQueryData<SoundCloudChartsResult>(soundCloudKeys.charts('top', 'soundcloud:genres:all-music', 30))?.tracks.find((t) => t.id === TRACK_B.id)?.repostsCount).toBe(2);
    expect(queryClient.getQueryData<SoundCloudTrack[]>(soundCloudKeys.related(TRACK_A.id))?.find((t) => t.id === TRACK_B.id)?.repostsCount).toBe(2);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id))?.repostsCount).toBe(4);

    await act(async () => {
      repostTrackDef.resolve({ ok: true });
      repostPlDef.resolve({ ok: true });
      await Promise.all([p1, p2]);
    });

    // Stale streamFeed & reposts refetches preserve the reposts!
    const staleStream = await fetchSoundCloudStreamFeed(35, null);
    expect(staleStream.tracks.map((t) => t.id)).toContain(TRACK_B.id);
    expect(staleStream.playlists.map((p) => p.id)).toContain(ALBUM_1.id);
    const staleReposts = await fetchSoundCloudReposts(35, null);
    expect(staleReposts.tracks.map((t) => t.id)).toContain(TRACK_B.id);
    expect(staleReposts.playlists.map((p) => p.id)).toContain(ALBUM_1.id);

    // Unrepost Track A (upload with self actor) keeps Track A in stream (de-badged) instead of removing!
    // Unrepost Track B (self-only repost) removes Track B from stream!
    mockCall.mockResolvedValue({ ok: true });
    await act(async () => {
      await trackRepost.result.current.mutateAsync({ trackId: TRACK_A.id, reposted: false });
      await trackRepost.result.current.mutateAsync({ trackId: TRACK_B.id, reposted: false });
    });
    const afterUnrepost = queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)!;
    expect(afterUnrepost.tracks.map((t) => t.id)).toEqual([TRACK_A.id]);
    expect(afterUnrepost.trackActivity?.[TRACK_A.id]?.byActors).toEqual([]);
  });

  it('Like/unlike track: puts newly liked at top even with cold trackMetaCache, patches embedded counts across all lists, resists stale refetch', async () => {
    // TRACK_C is NOT in trackMetaCache or trackDetails, only in search/related!
    const likeDef = createDeferred<{ ok: boolean }>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.setTrackLike') return likeDef.promise;
      if (method === 'soundcloud.libraryState') {
        return { likedTrackIds: [TRACK_A.id], repostedTrackIds: [], likedPlaylistIds: [], repostedPlaylistIds: [], followingIds: [], ownedPlaylistIds: [] };
      }
      if (method === 'soundcloud.playlist') {
        return { id: 'likes', title: 'Liked Tracks', owner: ME.name, ownerId: ME.id, artworkUrl: null, trackCount: 1, permalinkUrl: null, isAlbum: false, tracks: [TRACK_A] };
      }
      if (method === 'soundcloud.trackDetails') return TRACK_C;
      return { ok: true };
    });

    const { result } = renderHook(() => useSetSoundCloudTrackLike());
    let p!: Promise<{ ok: boolean }>;
    act(() => {
      p = result.current.mutateAsync({ trackId: TRACK_C.id, liked: true });
    });

    // BEFORE network resolves: TRACK_C is at index 0 of Liked Tracks!
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'))?.tracks?.map((t) => t.id)).toEqual([
      TRACK_C.id,
      TRACK_A.id,
    ]);
    expect(
      queryClient.getQueryData<InfiniteData<SoundCloudPlaylist>>(soundCloudKeys.likedTracksInfinite(50))?.pages[0]?.tracks?.map((t) => t.id),
    ).toEqual([TRACK_C.id, TRACK_A.id]);
    // Embedded likesCount bumped in search AND related!
    expect(queryClient.getQueryData<SoundCloudSearchResults>(soundCloudKeys.search('alpha', 'all', 0))?.tracks.find((t) => t.id === TRACK_C.id)?.likesCount).toBe(21);
    expect(queryClient.getQueryData<SoundCloudTrack[]>(soundCloudKeys.related(TRACK_A.id))?.find((t) => t.id === TRACK_C.id)?.likesCount).toBe(21);

    await act(async () => {
      likeDef.resolve({ ok: true });
      await p;
    });

    // Stale refetches cannot drop TRACK_C or revert its likesCount!
    const staleLib = await fetchSoundCloudLibraryState(false);
    expect(staleLib.likedTrackIds).toContain(TRACK_C.id);
    const staleLikes = await fetchSoundCloudPlaylist('likes');
    expect(staleLikes.tracks?.[0]?.id).toBe(TRACK_C.id);
    const staleDetails = await fetchSoundCloudTrackDetails(TRACK_C.id);
    expect(staleDetails.likesCount).toBe(21);
  });

  it('Add-to-playlist when detail is uncached updates count/artwork/guard immediately and submenu shows checkmarks + skips duplicate writes', async () => {
    // Remove detail cache for OWNED_PL!
    queryClient.removeQueries({ queryKey: soundCloudKeys.playlist(OWNED_PL.id) });
    const uncachedPl: SoundCloudPlaylist = { ...OWNED_PL, id: '702', title: 'Uncached Mix', tracks: undefined, trackCount: 3, artworkUrl: null };
    queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, [uncachedPl]);
    queryClient.setQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [uncachedPl.id],
    });

    const addDef = createDeferred<SoundCloudPlaylist>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.updatePlaylistTracks') return addDef.promise;
      if (method === 'soundcloud.playlists') return [uncachedPl];
      return {};
    });

    const { result } = renderHook(() => useUpdateSoundCloudPlaylistTracks());
    let p!: Promise<SoundCloudPlaylist>;
    act(() => {
      p = result.current.mutateAsync({ playlistId: uncachedPl.id, addTrackIds: [TRACK_B.id] });
    });

    // BEFORE network resolves: count bumped, artwork hinted, guard active!
    const afterAdd = queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)![0]!;
    expect(afterAdd.trackCount).toBe(4);
    expect(afterAdd.artworkUrl).toBe(TRACK_B.artworkUrl);
    expect(isTrackGuardedInPlaylist(uncachedPl.id, TRACK_B.id)).toBe(true);

    // Mount TrackMenu's PlaylistChoices for TRACK_B -> should show checked & count 4, clicking does NOT re-call API!
    const menuEl = document.createElement('div');
    document.body.appendChild(menuEl);
    const menuRoot = createRoot(menuEl);
    activeRoots.push({ root: menuRoot, el: menuEl });
    await act(async () => {
      menuRoot.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlaylistChoices videoId={soundCloudTrackKey(TRACK_B.id)} onDone={() => {}} onBack={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(menuEl.textContent).toContain('Uncached Mix');
    expect(menuEl.textContent).toContain('4');
    const rowBtn = [...menuEl.querySelectorAll('button')].find((b) => b.textContent?.includes('Uncached Mix'))!;
    const callsBefore = mockCall.mock.calls.filter((c) => c[0] === 'soundcloud.updatePlaylistTracks').length;
    await act(async () => {
      rowBtn.click();
    });
    const callsAfter = mockCall.mock.calls.filter((c) => c[0] === 'soundcloud.updatePlaylistTracks').length;
    expect(callsAfter).toBe(callsBefore);
    expect(useToast.getState().current?.message).toMatch(/already in/i);

    await act(async () => {
      addDef.resolve({ ...uncachedPl, trackCount: 4, tracks: [TRACK_B] });
      await p;
    });
    const staleList = await fetchSoundCloudPlaylists();
    expect(staleList.find((x) => x.id === uncachedPl.id)?.trackCount).toBe(4);
  });

  it('Concurrent mutations with precise rollback: failing like(TRACK_B) does NOT clobber repost(TRACK_A) or addTrack(OWNED_PL, TRACK_C)', async () => {
    const likeDef = createDeferred<{ ok: boolean }>();
    const repostDef = createDeferred<{ ok: boolean }>();
    const addDef = createDeferred<SoundCloudPlaylist>();

    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.setTrackLike') return likeDef.promise;
      if (method === 'soundcloud.setTrackRepost') return repostDef.promise;
      if (method === 'soundcloud.updatePlaylistTracks') return addDef.promise;
      return { ok: true };
    });

    const like = renderHook(() => useSetSoundCloudTrackLike());
    const repost = renderHook(() => useSetSoundCloudTrackRepost());
    const add = renderHook(() => useUpdateSoundCloudPlaylistTracks());

    let pLike!: Promise<{ ok: boolean }>;
    let pRepost!: Promise<{ ok: boolean }>;
    let pAdd!: Promise<SoundCloudPlaylist>;
    act(() => {
      pLike = like.result.current.mutateAsync({ trackId: TRACK_B.id, liked: true });
      pRepost = repost.result.current.mutateAsync({ trackId: TRACK_B.id, reposted: true });
      pAdd = add.result.current.mutateAsync({ playlistId: OWNED_PL.id, addTrackIds: [TRACK_C.id] });
    });

    // All three applied optimistically
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).toContain(TRACK_B.id);
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.repostedTrackIds).toContain(TRACK_B.id);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.tracks?.map((t) => t.id)).toContain(TRACK_C.id);

    // Repost & add succeed, like FAILS!
    await act(async () => {
      repostDef.resolve({ ok: true });
      addDef.resolve({ ...OWNED_PL, tracks: [TRACK_A, TRACK_C], trackCount: 2 });
      await Promise.all([pRepost, pAdd]);
      likeDef.reject(new Error('SoundCloud API HTTP 500'));
      await expect(pLike).rejects.toThrow('HTTP 500');
    });

    const finalState = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)!;
    // Like was rolled back cleanly:
    expect(finalState.likedTrackIds).not.toContain(TRACK_B.id);
    // Repost and add were NOT clobbered!
    expect(finalState.repostedTrackIds).toContain(TRACK_B.id);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id))?.tracks?.map((t) => t.id)).toEqual([
      TRACK_A.id,
      TRACK_C.id,
    ]);
  });

  it('Delete own playlist: removes optimistically everywhere while pending, resists stale refetch, and restores precisely on failure without clobbering concurrent like', async () => {
    const delDef = createDeferred<{ ok: boolean }>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.deletePlaylist') return delDef.promise;
      if (method === 'soundcloud.setTrackLike') return { ok: true };
      if (method === 'soundcloud.playlists') return [OWNED_PL];
      if (method === 'soundcloud.user') {
        return {
          user: ME,
          tracks: [],
          topTracks: [],
          playlists: [OWNED_PL],
          likes: [TRACK_A],
          likedPlaylists: [],
          reposts: [TRACK_A],
          repostedPlaylists: [],
        };
      }
      return {};
    });

    const del = renderHook(() => useDeleteSoundCloudPlaylist());
    const like = renderHook(() => useSetSoundCloudTrackLike());

    let pDel!: Promise<{ ok: boolean }>;
    act(() => {
      pDel = del.result.current.mutateAsync({ playlistId: OWNED_PL.id });
    });

    // Removed everywhere while pending
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.some((p) => p.id === OWNED_PL.id)).toBe(false);
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)?.playlists.some((p) => p.id === OWNED_PL.id)).toBe(false);

    // Concurrent like succeeds while delete is still pending!
    await act(async () => {
      await like.result.current.mutateAsync({ trackId: TRACK_B.id, liked: true });
    });

    // Delete fails -> restores OWNED_PL, leaves TRACK_B liked!
    await act(async () => {
      delDef.reject(new Error('SoundCloud API HTTP 500'));
      await expect(pDel).rejects.toThrow('HTTP 500');
    });

    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.some((p) => p.id === OWNED_PL.id)).toBe(true);
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).toContain(TRACK_B.id);

    // Retry succeeds -> stale user profile & playlists refetch cannot resurrect it!
    mockCall.mockResolvedValueOnce({ ok: true });
    await act(async () => {
      await del.result.current.mutateAsync({ playlistId: OWNED_PL.id });
    });
    const staleUser = await fetchSoundCloudUser(ME.id);
    expect(staleUser.playlists.some((p) => p.id === OWNED_PL.id)).toBe(false);
  });

  it('Follow/unfollow updates counts and lists immediately while pending and TrackList buttons never block inverse clicks', async () => {
    const followDef = createDeferred<{ ok: boolean }>();
    const likeDef = createDeferred<{ ok: boolean }>();
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.setFollow') return followDef.promise;
      if (method === 'soundcloud.setTrackLike') return likeDef.promise;
      return { ok: true };
    });

    const follow = renderHook(() => useSetSoundCloudFollow());
    act(() => {
      void follow.result.current.mutateAsync({ userId: ARTIST_2.id, following: true });
    });

    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.followingIds).toContain(ARTIST_2.id);
    expect((queryClient.getQueryData(soundCloudKeys.user(ARTIST_2.id)) as { user: SoundCloudUser }).user.followersCount).toBe(51);
    expect((queryClient.getQueryData(soundCloudKeys.user(ME.id)) as { user: SoundCloudUser }).user.followingsCount).toBe(6);

    // Render TrackList and click Like on TRACK_B -> button flips immediately and stays ENABLED (not disabled)!
    const listEl = document.createElement('div');
    document.body.appendChild(listEl);
    const listRoot = createRoot(listEl);
    activeRoots.push({ root: listRoot, el: listEl });
    await act(async () => {
      listRoot.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <TrackList tracks={[soundCloudTrackToTrack(TRACK_B, 1)]} variant="playlist" />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const likeBtn = listEl.querySelector('button[aria-label="Like Beta"]') as HTMLButtonElement;
    expect(likeBtn).toBeTruthy();
    await act(async () => {
      likeBtn.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    const libAfter = queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState);
    expect(libAfter?.likedTrackIds).toContain(TRACK_B.id);
    const unlikeBtn = listEl.querySelector('button[aria-label="Unlike Beta"]') as HTMLButtonElement;
    expect(unlikeBtn).toBeTruthy();
    expect(unlikeBtn.disabled).toBe(false);

    // Click inverse while first mutation is STILL pending: must flip back immediately!
    await act(async () => {
      unlikeBtn.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).not.toContain(TRACK_B.id);
    expect(listEl.querySelector('button[aria-label="Like Beta"]')).toBeTruthy();

    // Cleanly resolve pending promises
    await act(async () => {
      followDef.resolve({ ok: true });
      likeDef.resolve({ ok: true });
    });
  });
});
