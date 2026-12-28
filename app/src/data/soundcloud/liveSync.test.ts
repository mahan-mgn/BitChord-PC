// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import type {
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudStreamFeedResult,
  SoundCloudTrack,
  SoundCloudUser,
} from '@bitchord/shared/bridge';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import { rememberSoundCloudPlaylist, rememberSoundCloudTrack } from './api';
import {
  soundCloudKeys,
  useCreateSoundCloudPlaylist,
  useDeleteSoundCloudPlaylist,
  useRenameSoundCloudPlaylist,
  useSetSoundCloudPlaylistLike,
  useSetSoundCloudPlaylistRepost,
  useSetSoundCloudTrackLike,
  useSetSoundCloudTrackRepost,
  useUpdateSoundCloudPlaylistTracks,
} from './queries';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const ME: SoundCloudUser = {
  id: '10',
  name: 'Me',
  handle: 'me',
  avatarUrl: null,
  followersCount: 5,
  followingsCount: 3,
  trackCount: 1,
  likesCount: 1,
  description: null,
  permalinkUrl: null,
};

const TRACK_A: SoundCloudTrack = {
  id: '101',
  title: 'Track A',
  artist: 'Artist A',
  artistId: '20',
  artistAvatarUrl: null,
  artworkUrl: 'https://i1.sndcdn.com/a.jpg',
  durationSec: 180,
  permalinkUrl: 'https://soundcloud.com/a/101',
  genre: 'Electronic',
  playbackCount: 100,
  snipped: false,
  likesCount: 10,
  repostsCount: 4,
};

const TRACK_B: SoundCloudTrack = {
  ...TRACK_A,
  id: '102',
  title: 'Track B',
  likesCount: 2,
  repostsCount: 1,
};

const ALBUM_1: SoundCloudPlaylist = {
  id: '501',
  title: 'Album One',
  owner: 'Artist A',
  ownerId: '20',
  artworkUrl: 'https://i1.sndcdn.com/album1.jpg',
  trackCount: 2,
  permalinkUrl: 'https://soundcloud.com/a/sets/501',
  isAlbum: true,
  likesCount: 7,
  repostsCount: 3,
  tracks: [TRACK_A, TRACK_B],
};

const OWNED_PL: SoundCloudPlaylist = {
  id: '701',
  title: 'My Mix',
  owner: 'Me',
  ownerId: '10',
  artworkUrl: 'https://i1.sndcdn.com/mix.jpg',
  trackCount: 1,
  permalinkUrl: 'https://soundcloud.com/me/sets/701',
  isAlbum: false,
  sharing: 'public',
  tracks: [TRACK_A],
};

function seedCaches(mockCall: ReturnType<typeof vi.fn>) {
  queryClient.clear();
  queryClient.setQueryData(extensionQueryKey, {
    info: { version: '0.4.4', protocol: 1, browser: 'chromium', capabilities: ['soundcloud'] },
    bridge: { call: mockCall },
  });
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
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id), ALBUM_1);
  queryClient.setQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(OWNED_PL.id), OWNED_PL);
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
  queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts, {
    tracks: [TRACK_A],
    playlists: [],
    nextHref: null,
  });
  queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.repostsInfinite(35), {
    pageParams: [null],
    pages: [{ tracks: [TRACK_A], playlists: [], nextHref: null }],
  });
  queryClient.setQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists, [
    { id: 'likes', title: 'Liked Tracks', owner: ME.name, ownerId: ME.id, artworkUrl: null, trackCount: 1, permalinkUrl: null, isAlbum: false },
    OWNED_PL,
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
  rememberSoundCloudTrack(TRACK_A);
  rememberSoundCloudTrack(TRACK_B);
  rememberSoundCloudPlaylist(ALBUM_1);
  rememberSoundCloudPlaylist(OWNED_PL);
}

describe('SoundCloud live cache updates', () => {
  const mockCall = vi.fn();

  beforeEach(() => {
    mockCall.mockReset();
    seedCaches(mockCall);
  });

  afterEach(() => {
    for (const { root, el } of activeRoots) {
      act(() => root.unmount());
      el.remove();
    }
    activeRoots = [];
  });

  it('syncs track like/unlike immediately across likes, track details, and own profile', async () => {
    mockCall.mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useSetSoundCloudTrackLike());

    await act(async () => {
      await result.current.mutateAsync({ trackId: TRACK_B.id, liked: true });
    });

    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).toContain(TRACK_B.id);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'))?.tracks?.map((t) => t.id)).toEqual([
      TRACK_B.id,
      TRACK_A.id,
    ]);
    expect(
      queryClient.getQueryData<InfiniteData<SoundCloudPlaylist>>(soundCloudKeys.likedTracksInfinite(50))?.pages[0]?.tracks?.map((t) => t.id),
    ).toEqual([TRACK_B.id, TRACK_A.id]);
    expect(queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_B.id))?.likesCount).toBe(3);
    expect((queryClient.getQueryData(soundCloudKeys.user(ME.id)) as { likes: SoundCloudTrack[]; user: SoundCloudUser }).likes.map((t) => t.id)).toEqual([
      TRACK_B.id,
      TRACK_A.id,
    ]);

    await act(async () => {
      await result.current.mutateAsync({ trackId: TRACK_B.id, liked: false });
    });

    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).not.toContain(TRACK_B.id);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'))?.tracks?.map((t) => t.id)).toEqual([
      TRACK_A.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_B.id))?.likesCount).toBe(2);
    expect((queryClient.getQueryData(soundCloudKeys.user(ME.id)) as { likes: SoundCloudTrack[] }).likes.map((t) => t.id)).toEqual([
      TRACK_A.id,
    ]);
  });

  it('rolls back optimistic track like when request fails', async () => {
    mockCall.mockRejectedValueOnce(new Error('network error'));
    const { result } = renderHook(() => useSetSoundCloudTrackLike());

    await act(async () => {
      await expect(result.current.mutateAsync({ trackId: TRACK_A.id, liked: false })).rejects.toThrow('network error');
    });

    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.likedTrackIds).toContain(TRACK_A.id);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('likes'))?.tracks?.map((t) => t.id)).toEqual([
      TRACK_A.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_A.id))?.likesCount).toBe(10);
  });

  it('syncs track and album repost/unrepost immediately across repost feeds, details, and profile', async () => {
    mockCall.mockResolvedValue({ ok: true });
    const trackRepost = renderHook(() => useSetSoundCloudTrackRepost());
    const plRepost = renderHook(() => useSetSoundCloudPlaylistRepost());

    await act(async () => {
      await trackRepost.result.current.mutateAsync({ trackId: TRACK_B.id, reposted: true });
      await plRepost.result.current.mutateAsync({ playlistId: ALBUM_1.id, reposted: true });
    });

    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.tracks.map((t) => t.id)).toEqual([
      TRACK_B.id,
      TRACK_A.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.playlists.map((p) => p.id)).toEqual([
      ALBUM_1.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id))?.repostsCount).toBe(4);
    expect(queryClient.getQueryData<SoundCloudTrack>(soundCloudKeys.trackDetails(TRACK_B.id))?.repostsCount).toBe(2);

    await act(async () => {
      await trackRepost.result.current.mutateAsync({ trackId: TRACK_B.id, reposted: false });
      await plRepost.result.current.mutateAsync({ playlistId: ALBUM_1.id, reposted: false });
    });

    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.tracks.map((t) => t.id)).toEqual([
      TRACK_A.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.playlists).toEqual([]);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id))?.repostsCount).toBe(3);
  });

  it('syncs album like/unlike immediately across playlists list, album detail, and profile', async () => {
    mockCall.mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useSetSoundCloudPlaylistLike());

    await act(async () => {
      await result.current.mutateAsync({ playlistId: ALBUM_1.id, liked: true });
    });

    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.map((p) => p.id)).toEqual([
      'likes',
      ALBUM_1.id,
      OWNED_PL.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id))?.likesCount).toBe(8);
    expect((queryClient.getQueryData(soundCloudKeys.user(ME.id)) as { likedPlaylists: SoundCloudPlaylist[] }).likedPlaylists.map((p) => p.id)).toEqual([
      ALBUM_1.id,
    ]);

    await act(async () => {
      await result.current.mutateAsync({ playlistId: ALBUM_1.id, liked: false });
    });

    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.map((p) => p.id)).toEqual([
      'likes',
      OWNED_PL.id,
    ]);
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist(ALBUM_1.id))?.likesCount).toBe(7);
  });

  it('syncs playlist create, add/remove tracks, rename, and delete immediately everywhere', async () => {
    const created: SoundCloudPlaylist = {
      id: '900',
      title: 'Fresh List',
      owner: ME.name,
      ownerId: ME.id,
      artworkUrl: null,
      trackCount: 0,
      permalinkUrl: null,
      isAlbum: false,
      sharing: 'public',
      tracks: [],
    };
    const createHook = renderHook(() => useCreateSoundCloudPlaylist());
    mockCall.mockResolvedValueOnce(created);
    await act(async () => {
      await createHook.result.current.mutateAsync({ title: 'Fresh List', sharing: 'public' });
    });
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.ownedPlaylistIds).toContain('900');
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.map((p) => p.id)).toEqual([
      'likes',
      '900',
      OWNED_PL.id,
    ]);

    const updateHook = renderHook(() => useUpdateSoundCloudPlaylistTracks());
    mockCall.mockResolvedValueOnce({ ...created, tracks: [TRACK_A], trackCount: 1 });
    await act(async () => {
      await updateHook.result.current.mutateAsync({ playlistId: '900', addTrackIds: [TRACK_A.id] });
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('900'))?.trackCount).toBe(1);
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === '900')?.trackCount).toBe(1);

    mockCall.mockResolvedValueOnce({ ...created, tracks: [], trackCount: 0 });
    await act(async () => {
      await updateHook.result.current.mutateAsync({ playlistId: '900', removeTrackId: TRACK_A.id });
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist>(soundCloudKeys.playlist('900'))?.tracks).toEqual([]);
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === '900')?.trackCount).toBe(0);

    const renameHook = renderHook(() => useRenameSoundCloudPlaylist());
    mockCall.mockResolvedValueOnce({ ...created, title: 'Renamed List', sharing: 'private' });
    await act(async () => {
      await renameHook.result.current.mutateAsync({ playlistId: '900', title: 'Renamed List', sharing: 'private' });
    });
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.find((p) => p.id === '900')?.title).toBe(
      'Renamed List',
    );

    const deleteHook = renderHook(() => useDeleteSoundCloudPlaylist());
    mockCall.mockResolvedValueOnce({ ok: true });
    await act(async () => {
      await deleteHook.result.current.mutateAsync({ playlistId: '900' });
    });
    expect(queryClient.getQueryData<SoundCloudLibraryState>(soundCloudKeys.libraryState)?.ownedPlaylistIds).not.toContain('900');
    expect(queryClient.getQueryData<SoundCloudPlaylist[]>(soundCloudKeys.playlists)?.map((p) => p.id)).toEqual([
      'likes',
      OWNED_PL.id,
    ]);
    expect((queryClient.getQueryData(soundCloudKeys.user(ME.id)) as { playlists: SoundCloudPlaylist[] }).playlists.map((p) => p.id)).toEqual([
      OWNED_PL.id,
    ]);
  });
});
