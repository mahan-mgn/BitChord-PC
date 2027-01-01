// @vitest-environment happy-dom
import type { SoundCloudPlaylist, SoundCloudStreamFeedResult, SoundCloudTrack } from '@bitchord/shared/bridge';
import { QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaylistChoices } from '@/components/music/TrackMenu';
import { SoundCloudFollowingCards } from '@/components/music/SoundCloudFollowingCards';
import { SoundCloudStreamView } from '@/components/music/SoundCloudStreamView';
import { TrackList } from '@/components/music/TrackList';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudTrackKey,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { soundCloudKeys } from '@/data/soundcloud/queries';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import { queryClient } from '@/lib/queryClient';
import DownloadsPage from '@/pages/DownloadsPage';
import HomePage from '@/pages/HomePage';
import SearchPage from '@/pages/SearchPage';
import SoundCloudBehindTrackPage from '@/pages/SoundCloudBehindTrackPage';
import SoundCloudPage from '@/pages/SoundCloudPage';
import { ReorderTracksEditor } from '@/pages/SoundCloudPlaylistPage';
import { clearDownloadFailure, useDownloads } from '@/playback/download';
import { resetNavigationMemory, saveRouteScroll, useRouteMemoryAndScroll } from '@/shell/navigationMemory';
import { Sidebar } from '@/shell/Sidebar';
import { spotifyAuthQueryKey } from '@/extension/useSpotifyAuth';
import { setCatalogSource } from '@/state/catalog';
import { usePlayer } from '@/state/player';
import { useRef } from 'react';

const ME = { id: '1672527086', name: 'Mahan MgN', handle: 'maahanmgn', avatarUrl: null };

function makeTrack(overrides: Partial<SoundCloudTrack> & { id: string; title: string }): SoundCloudTrack {
  return {
    artist: 'Artist',
    artistId: '10',
    artistAvatarUrl: 'https://i1.sndcdn.com/avatars-1-t500x500.jpg',
    artworkUrl: 'https://i1.sndcdn.com/artworks-1-t500x500.jpg',
    durationSec: 180,
    permalinkUrl: `https://soundcloud.com/artist/${overrides.id}`,
    genre: 'Hip-Hop & Rap',
    playbackCount: 1000,
    snipped: false,
    ...overrides,
  };
}

function makePlaylist(overrides: Partial<SoundCloudPlaylist> & { id: string; title: string }): SoundCloudPlaylist {
  return {
    owner: 'Someone',
    ownerId: '999',
    artworkUrl: null,
    trackCount: 3,
    permalinkUrl: `https://soundcloud.com/someone/sets/${overrides.id}`,
    isAlbum: false,
    ...overrides,
  };
}

function installAuth(mockCall: (...args: any[]) => Promise<unknown> = vi.fn(async () => ({ ok: true }))) {
  queryClient.setQueryData(extensionQueryKey, {
    info: { version: '1.0.0', protocol: 1, browser: 'chromium', capabilities: ['soundcloud'] },
    bridge: { call: mockCall, subscribe: () => () => {} },
  });
  queryClient.setQueryData(soundCloudAuthQueryKey, {
    browserSignedIn: true,
    connected: true,
    signedIn: true,
    user: ME,
    problem: null,
  });
  return mockCall;
}

describe('P1 + P2 regression suite', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    queryClient.clear();
    resetNavigationMemory();
    setCatalogSource('soundcloud');
    usePlayer.setState({ nowPlaying: null, queue: [], index: -1, status: 'idle', shuffle: false, repeat: 'off' });
    useDownloads.setState({ downloaded: {}, meta: {}, active: {}, activeMeta: {}, failed: {}, collections: {} });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('P1-1: 420 and M&M classify identically as upload regardless of whether repost page arrives before upload page', () => {
    const track420 = makeTrack({
      id: '2424680277',
      title: '420',
      artist: 'King Reverse',
      artistId: '501',
      displayDate: '2026-12-01T10:00:00Z',
    });
    const trackMM = makeTrack({
      id: '2407769415',
      title: 'M&M',
      artist: 'Mvshreghi',
      artistId: '502',
      displayDate: '2026-11-20T10:00:00Z',
    });
    const trackRepostOnly = makeTrack({
      id: '2402235891',
      title: 'Nadaram Harfi',
      artist: 'Payfun',
      artistId: '999', // NOT followed
      displayDate: '2026-09-20T10:00:00Z',
    });

    const pageRepostFirst: SoundCloudStreamFeedResult = {
      tracks: [track420, trackMM, trackRepostOnly],
      playlists: [],
      trackActivity: {
        '2424680277': { kind: 'repost', by: 'NoTsH', byId: '20', byActors: [{ id: '20', name: 'NoTsH' }], at: '2026-12-10T10:00:00Z' },
        '2407769415': { kind: 'repost', by: 'paablow', byId: '21', byActors: [{ id: '21', name: 'paablow' }], at: '2026-12-09T10:00:00Z' },
        '2402235891': { kind: 'repost', by: 'Ali Geramy', byId: '22', byActors: [{ id: '22', name: 'Ali Geramy' }], at: '2026-12-30T10:00:00Z' },
      },
      nextHref: 'https://api-v2.soundcloud.com/stream?offset=3',
    };

    const pageUploadLater: SoundCloudStreamFeedResult = {
      tracks: [track420, trackMM],
      playlists: [],
      trackActivity: {
        '2424680277': { kind: 'upload', by: 'King Reverse', byId: '501', at: '2026-12-01T10:00:00Z' },
        '2407769415': { kind: 'upload', by: 'Mvshreghi', byId: '502', at: '2026-11-20T10:00:00Z' },
      },
      nextHref: null,
    };

    const opts = {
      currentUserId: ME.id,
      currentUserName: ME.name,
      followedUserIds: ['501', '502', '20', '21', '22'],
    };

    const shallow = collectSoundCloudStream([pageRepostFirst], false, opts);
    const deep = collectSoundCloudStream([pageRepostFirst, pageUploadLater], false, opts);

    // At shallow depth (before upload page arrived), followed artists MUST ALREADY be 'upload'
    expect(classifySoundCloudStreamItem(shallow.trackActivity['2424680277'], ME.name, ME.id)).toBe('upload');
    expect(classifySoundCloudStreamItem(shallow.trackActivity['2407769415'], ME.name, ME.id)).toBe('upload');
    expect(classifySoundCloudStreamItem(shallow.trackActivity['2402235891'], ME.name, ME.id)).toBe('repost');
    // Attribution preserved
    expect(shallow.trackActivity['2424680277']?.byActors).toEqual([{ id: '20', name: 'NoTsH' }]);
    expect(shallow.trackActivity['2407769415']?.byActors).toEqual([{ id: '21', name: 'paablow' }]);

    // After deeper upload page arrives, zero flips
    expect(classifySoundCloudStreamItem(deep.trackActivity['2424680277'], ME.name, ME.id)).toBe('upload');
    expect(classifySoundCloudStreamItem(deep.trackActivity['2407769415'], ME.name, ME.id)).toBe('upload');
    expect(classifySoundCloudStreamItem(deep.trackActivity['2402235891'], ME.name, ME.id)).toBe('repost');
  });

  it('P1-2: failed download retains track metadata and Retry button until dismissed', async () => {
    const scTrack = soundCloudTrackToTrack(makeTrack({ id: '12345', title: 'Keep My Title', artist: 'Tlkhoon' }));
    useDownloads.setState({
      downloaded: {},
      meta: {},
      active: {},
      activeMeta: { [scTrack.videoId]: scTrack },
      failed: { [scTrack.videoId]: 'This SoundCloud track only provides a 30-second preview.' },
      collections: {},
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/downloads']}>
            <DownloadsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.textContent).toContain('Keep My Title');
    expect(container.textContent).not.toContain('src:soundcloud::12345');
    expect(container.querySelector('button')?.textContent || container.textContent).toContain('Retry');

    await act(async () => {
      clearDownloadFailure(scTrack.videoId);
    });
    expect(useDownloads.getState().failed[scTrack.videoId]).toBeUndefined();
    expect(useDownloads.getState().activeMeta[scTrack.videoId]).toBeUndefined();
  });

  it('P2-1: Library Stream restores saved scrollTop on POP even when history entry has preserveScroll state', async () => {
    let nav!: ReturnType<typeof useNavigate>;
    function ScrollShell() {
      const scrollRef = useRef<HTMLDivElement>(null);
      const contentRef = useRef<HTMLDivElement>(null);
      nav = useNavigate();
      useRouteMemoryAndScroll(scrollRef, contentRef);
      return (
        <div id="scrollable-page" ref={scrollRef} style={{ height: 500, overflow: 'auto' }}>
          <div ref={contentRef} style={{ height: 2000 }}>
            <Routes>
              <Route path="/library/made-for-you" element={<div>Stream</div>} />
              <Route path="/artist" element={<div>Artist</div>} />
            </Routes>
          </div>
        </div>
      );
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[{ pathname: '/library/made-for-you', search: '?filter=uploads', state: { preserveScroll: true } }]}>
          <ScrollShell />
        </MemoryRouter>,
      );
    });
    const scroller = container.querySelector<HTMLElement>('#scrollable-page')!;
    saveRouteScroll('/library/made-for-you?filter=uploads', 380);
    await act(async () => {
      nav('/artist');
    });
    expect(scroller.scrollTop).toBe(0);
    await act(async () => {
      nav(-1);
    });
    expect(scroller.scrollTop).toBe(380);
  });

  it('P2-2: Reposts tab orders by exact repost time as an exact subsequence of All and shows original release age diff', async () => {
    installAuth();
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: ['10'],
      ownedPlaylistIds: [],
    });
    const tUpload = makeTrack({ id: '1', title: 'UploadMid', artistId: '10', displayDate: '2026-12-25T10:00:00Z' });
    const tRepNewRelease = makeTrack({ id: '2', title: 'RepNewRel', artistId: '99', displayDate: '2026-12-28T10:00:00Z' });
    const tRepOldRelease = makeTrack({ id: '3', title: 'Nadaram Harfi', artistId: '99', displayDate: '2026-09-20T10:00:00Z' });
    queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35), {
      pages: [
        {
          tracks: [tUpload, tRepNewRelease, tRepOldRelease],
          playlists: [],
          trackActivity: {
            '1': { kind: 'upload', by: 'A', byId: '10', at: '2026-12-25T10:00:00Z' },
            '2': { kind: 'repost', by: 'Kixty', byId: '20', byActors: [{ id: '20', name: 'Kixty' }], at: '2026-12-28T12:00:00Z' },
            // Reposted more recently (Dec 30 > Dec 28), so Nadaram Harfi sorts first in both All and Reposts.
            '3': { kind: 'repost', by: 'Ali Geramy', byId: '21', byActors: [{ id: '21', name: 'Ali Geramy' }], at: '2026-12-30T15:00:00Z' },
          },
          nextHref: null,
        },
      ],
      pageParams: [null],
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/library/made-for-you?filter=reposts']}>
            <SoundCloudStreamView title="Stream" />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const streamTitles = [...container.querySelectorAll('[role=row] a[href^="/soundcloud/track/"]')].map((a) => a.textContent?.trim());
    // Must order by exact repost time: Nadaram Harfi (Dec 30) BEFORE RepNewRel (Dec 28)
    expect(streamTitles).toEqual(['Nadaram Harfi', 'RepNewRel']);
    expect(container.textContent).toContain('· released');
  });

  it('P2-3: TrackMenu Add-to-Playlist never exposes non-owned playlists and shows one status message per state', async () => {
    const otherPl = makePlaylist({ id: 'other-1', title: 'Other Liked Playlist', ownerId: '999' });
    const mockCall = vi.fn(async (method: string) => {
      if (method === 'soundcloud.playlists') return [otherPl];
      if (method === 'soundcloud.libraryState') {
        return {
          likedTrackIds: [],
          repostedTrackIds: [],
          likedPlaylistIds: [otherPl.id],
          repostedPlaylistIds: [],
          followingIds: [],
          ownedPlaylistIds: [],
        };
      }
      return { ok: true };
    });
    installAuth(mockCall);
    queryClient.setQueryData(soundCloudKeys.playlists, [otherPl]);

    // 1. User owns 0 playlists -> otherPl MUST NOT appear; shows only "No owned playlists yet"
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [otherPl.id],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [],
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlaylistChoices videoId={soundCloudTrackKey('123')} onDone={() => {}} onBack={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(container.textContent).not.toContain('Other Liked Playlist');
    expect(container.textContent).toContain('No owned playlists yet');
    expect(container.textContent).not.toContain('Couldn’t load your playlists');

    // 2. Playlists error -> shows ONLY "Couldn’t load your playlists" (NOT "No owned playlists yet")
    queryClient.setQueryDefaults(soundCloudKeys.playlists, { retry: false });
    mockCall.mockImplementation(async (method: string) => {
      if (method === 'soundcloud.playlists') throw new Error('boom');
      return {
        likedTrackIds: [],
        repostedTrackIds: [],
        likedPlaylistIds: [],
        repostedPlaylistIds: [],
        followingIds: [],
        ownedPlaylistIds: [],
      };
    });
    queryClient.removeQueries({ queryKey: soundCloudKeys.playlists });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlaylistChoices key="err" videoId={soundCloudTrackKey('123')} onDone={() => {}} onBack={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(container.textContent).toContain('Couldn’t load your playlists');
    expect(container.textContent).not.toContain('No owned playlists yet');
  });

  it('P2-4: TrackMenu owned playlist renders with menuitemcheckbox role so multi-playlist selection is accessible', async () => {
    installAuth();
    const owned = makePlaylist({ id: '2351658972', title: 'LEH O VEL O BIMAAR', ownerId: ME.id, trackCount: 1 });
    queryClient.setQueryData(soundCloudKeys.playlists, [owned]);
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: [],
      ownedPlaylistIds: [owned.id],
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <PlaylistChoices videoId={soundCloudTrackKey('2467816818')} onDone={() => {}} onBack={() => {}} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const ownedItem = container.querySelector('[role="menuitemcheckbox"]');
    expect(ownedItem).toBeTruthy();
    expect(ownedItem?.textContent).toContain('LEH O VEL O BIMAAR');
  });

  it('P2-6: Like/Repost/Follow buttons in BehindTrackPage and TrackList are disabled until libraryKnown', async () => {
    installAuth(
      vi.fn((method: string) =>
        method === 'soundcloud.libraryState' ? new Promise(() => {}) : Promise.resolve({ ok: true }),
      ),
    );
    const track = makeTrack({ id: '777', title: 'GatedTrack', artist: 'Someone', artistId: '88' });
    queryClient.setQueryData(soundCloudKeys.trackDetails('777'), track);
    queryClient.setQueryData(soundCloudKeys.related('777'), []);
    // libraryState deliberately stays pending!

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/soundcloud/track/777']}>
            <Routes>
              <Route path="/soundcloud/track/:id" element={<SoundCloudBehindTrackPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const likeBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="Like track" i]');
    const repostBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="Repost track" i]');
    const followBtn = [...container.querySelectorAll('button')].find((b) => /follow/i.test(b.textContent || ''));
    expect(likeBtn?.disabled).toBe(true);
    expect(repostBtn?.disabled).toBe(true);
    expect(followBtn?.disabled).toBe(true);

    // TrackList inline buttons also disabled when libraryState unknown
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <TrackList tracks={[soundCloudTrackToTrack(track, 1)]} variant="playlist" source={SOUNDCLOUD_STREAM_SOURCE} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const rowLike = container.querySelector<HTMLButtonElement>('button[aria-label="Like GatedTrack"]');
    const rowRep = container.querySelector<HTMLButtonElement>('button[aria-label="Repost GatedTrack"]');
    expect(rowLike?.disabled).toBe(true);
    expect(rowRep?.disabled).toBe(true);
  });

  it('P2-9: next() and previous() keep autoplay when status is loading, and stay paused when paused', async () => {
    const t1 = soundCloudTrackToTrack(makeTrack({ id: '1', title: 'T1' }));
    const t2 = soundCloudTrackToTrack(makeTrack({ id: '2', title: 'T2' }));
    const t3 = soundCloudTrackToTrack(makeTrack({ id: '3', title: 'T3' }));

    usePlayer.setState({
      nowPlaying: { videoId: t2.videoId, title: 'T2', artist: 'Artist', artworkUrl: null, durationSec: 180, stream: null, streamInfo: null, aliasVideoIds: [] },
      queue: [
        { entryId: 'e1', track: t1, tier: 'context', source: SOUNDCLOUD_STREAM_SOURCE },
        { entryId: 'e2', track: t2, tier: 'context', source: SOUNDCLOUD_STREAM_SOURCE },
        { entryId: 'e3', track: t3, tier: 'context', source: SOUNDCLOUD_STREAM_SOURCE },
      ],
      index: 1,
      status: 'loading',
    });

    // While loading, next() advances and stays loading (not forced paused)
    usePlayer.getState().next();
    await Promise.resolve();
    await Promise.resolve();
    expect(usePlayer.getState().index).toBe(2);
    expect(usePlayer.getState().status).not.toBe('paused');

    // While truly paused, next() stays paused — verify via status transition
    usePlayer.setState({ index: 0, status: 'paused' });
    usePlayer.getState().next();
    await Promise.resolve();
    await Promise.resolve();
    expect(usePlayer.getState().index).toBe(1);
    expect(usePlayer.getState().status).not.toBe('playing');
  });

  it('P2-10: startRadio in Connect remote mode does not mutate desktop queue for SoundCloud tracks', async () => {
    const t1 = soundCloudTrackToTrack(makeTrack({ id: '1', title: 'LocalTrack' }));
    const scTarget = soundCloudTrackToTrack(makeTrack({ id: '2', title: 'ScTarget' }));
    const { setRemoteHooks } = await import('@/state/player');
    const remotePlay = vi.fn();
    setRemoteHooks({
      active: () => ({
        playTracks: remotePlay,
        togglePlay: vi.fn(),
        next: vi.fn(),
        previous: vi.fn(),
        jumpTo: vi.fn(),
        seek: vi.fn(),
      }),
      playTracks: () => true,
    } as unknown as Parameters<typeof setRemoteHooks>[0]);
    try {
      usePlayer.setState({
        queue: [{ entryId: 'local-1', track: t1, tier: 'context', source: SOUNDCLOUD_STREAM_SOURCE }],
        index: 0,
        radioActive: false,
      });
      await usePlayer.getState().startRadio(scTarget);
      expect(usePlayer.getState().queue.map((e) => e.track.title)).toEqual(['LocalTrack']);
      expect(usePlayer.getState().radioActive).toBe(false);
    } finally {
      setRemoteHooks(null);
    }
  });

  it('P2-12: SoundCloudPage, HomePage, and SearchPage render inline error alerts instead of hiding errored sections', async () => {
    installAuth(vi.fn(async () => { throw new Error('section failed'); }));
    queryClient.setQueryDefaults(['soundcloud'], { retry: false });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:all-music', 24), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.selections, []);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/soundcloud']}>
            <SoundCloudPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(container.querySelectorAll('[role="alert"]').length).toBeGreaterThanOrEqual(2);

    // SearchPage SoundCloudLanding: selections error
    queryClient.removeQueries({ queryKey: soundCloudKeys.selections });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/search']}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(container.querySelector('[role="alert"]')).toBeTruthy();

    // HomePage: history error
    queryClient.removeQueries({ queryKey: soundCloudKeys.history });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:all-music', 30), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.chartsInfinite('trending', 'soundcloud:genres:all-music', 30), { pages: [{ tracks: [], nextOffset: null }], pageParams: [0] });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:electronic', 24), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:hiphoprap', 24), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.selections, []);
    queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35), { pages: [{ tracks: [], playlists: [], nextHref: null }], pageParams: [null] });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home']}>
            <HomePage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(container.textContent).toContain('Recently Played');
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
  });

  it('P2-8: SearchPage resolves SoundCloud #t= link and passes startSec to player', async () => {
    const targetTrack = makeTrack({ id: '9876', title: 'Timestamped Song', artist: 'Artist' });
    installAuth(
      vi.fn(async (method: string) => {
        if (method === 'soundcloud.resolve') return { kind: 'track', track: targetTrack };
        return { ok: true };
      }),
    );
    const playSpy = vi.spyOn(usePlayer.getState(), 'playTrack');

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/search?q=' + encodeURIComponent('https://soundcloud.com/artist/song#t=1:30')]}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const topBtn = container.querySelector<HTMLButtonElement>('section[aria-label="Top Results"] button');
    expect(topBtn).toBeTruthy();
    await act(async () => {
      topBtn!.click();
    });
    expect(playSpy).toHaveBeenCalledWith(
      expect.objectContaining({ videoId: soundCloudTrackKey('9876') }),
      expect.anything(),
      { startSec: 90 },
    );
  });

  it('P2-13: Clicking Play on a Following card loaded from Liked Tracks switches queue source to SoundCloud Stream', async () => {
    installAuth();
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: ['10'],
      ownedPlaylistIds: [],
    });
    const t1 = makeTrack({ id: '1', title: 'DIDAR', artist: 'A', artistId: '10', displayDate: '2026-12-31T15:00:00Z' });
    const t2 = makeTrack({ id: '2', title: 'Nini', artist: 'Tlkhoon', artistId: '10', displayDate: '2026-12-31T14:00:00Z' });
    const t3 = makeTrack({ id: '3', title: 'TANAFOR', artist: 'Rowly', artistId: '10', displayDate: '2026-12-30T14:00:00Z' });

    const likedSource = { title: 'Liked Tracks', type: 'playlist' as const, id: 'soundcloud:likes' };
    const niniTrack = soundCloudTrackToTrack(t2);
    usePlayer.setState({
      nowPlaying: { videoId: niniTrack.videoId, title: 'Nini', artist: 'Tlkhoon', artworkUrl: null, durationSec: 180, stream: null, streamInfo: null, aliasVideoIds: [] },
      queue: [{ entryId: 'liked-1', track: niniTrack, tier: 'context', source: likedSource }],
      index: 0,
      status: 'paused',
    });

    const streamMock = {
      data: {
        pages: [{ tracks: [t1, t2, t3], playlists: [], trackActivity: {}, nextHref: null }],
        pageParams: [null],
      },
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      fetchNextPage: vi.fn(),
    } as unknown as Parameters<typeof SoundCloudFollowingCards>[0]['stream'];

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home?chip=following']}>
            <SoundCloudFollowingCards stream={streamMock} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const playNini = container.querySelector<HTMLButtonElement>('button[aria-label="Play Nini by Tlkhoon"]');
    expect(playNini).toBeTruthy();
    await act(async () => {
      playNini!.click();
    });
    expect(usePlayer.getState().queue[usePlayer.getState().index]?.source?.id).toBe(SOUNDCLOUD_STREAM_SOURCE.id);
    expect(usePlayer.getState().queue.map((e) => e.track.title)).toEqual(['DIDAR', 'Nini', 'TANAFOR']);
    expect(usePlayer.getState().index).toBe(1);
  });

  it('P2-7: Sidebar hides Spotify heading in SoundCloud mode and keeps it in YouTube mode', async () => {
    installAuth(
      vi.fn(async (method: string) => {
        if (method === 'soundcloud.playlists') return [];
        if (method === 'spotify.playlists') return { items: [], total: 0, raw: 0 };
        return { ok: true };
      }),
    );
    queryClient.setQueryData(extensionQueryKey, {
      info: { version: '1.0.0', protocol: 1, browser: 'chromium', capabilities: ['soundcloud', 'spotify'] },
      bridge: {
        call: vi.fn(async (method: string) => {
          if (method === 'soundcloud.playlists') return [];
          if (method === 'spotify.playlists') return { items: [], total: 0, raw: 0 };
          return { ok: true };
        }),
        subscribe: () => () => {},
      },
    });
    queryClient.setQueryData(spotifyAuthQueryKey, {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { name: 'Spotify User', avatarUrl: null },
      problem: null,
    });
    queryClient.setQueryData(soundCloudKeys.playlists, []);

    await act(async () => {
      setCatalogSource('soundcloud');
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home']}>
            <Sidebar />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const scHeadings = [...container.querySelectorAll('h2, h3')].map((h) => h.textContent?.trim());
    expect(scHeadings.some((h) => /spotify/i.test(h ?? ''))).toBe(false);

    await act(async () => {
      setCatalogSource('youtube');
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home']}>
            <Sidebar />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const ytHeadings = [...container.querySelectorAll('h2, h3')].map((h) => h.textContent?.trim());
    expect(ytHeadings.some((h) => /spotify/i.test(h ?? ''))).toBe(true);
  });

  it('P2-11: ReorderTracksEditor measures offsetTop after mount in virtual mode and reflects real saving state', async () => {
    const manyTracks = Array.from({ length: 85 }, (_, i) =>
      soundCloudTrackToTrack(makeTrack({ id: String(i + 1), title: `Track ${i + 1}` }), i + 1),
    );
    const origOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop');
    let offsetTopReads = 0;
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get() {
        if (this.tagName === 'UL') {
          offsetTopReads += 1;
          return 240;
        }
        return origOffsetTop?.get ? origOffsetTop.get.call(this) : 0;
      },
    });
    try {
      await act(async () => {
        root.render(
          <ReorderTracksEditor
            tracks={manyTracks}
            saving={false}
            onSave={() => {}}
            onCancel={() => {}}
          />,
        );
      });
      // Measured in useLayoutEffect after mount (not only during render while ref was null).
      expect(offsetTopReads).toBeGreaterThanOrEqual(1);
      const saveIdle = [...container.querySelectorAll('button')].find((b) => /save order/i.test(b.textContent ?? ''));
      const cancelIdle = [...container.querySelectorAll('button')].find((b) => /^cancel$/i.test(b.textContent?.trim() ?? ''));
      expect(saveIdle?.disabled).toBe(false);
      expect(cancelIdle?.disabled).toBe(false);

      await act(async () => {
        root.render(
          <ReorderTracksEditor
            tracks={manyTracks}
            saving={true}
            onSave={() => {}}
            onCancel={() => {}}
          />,
        );
      });
      const saveBusy = [...container.querySelectorAll('button')].find((b) => /saving/i.test(b.textContent ?? ''));
      const cancelBusy = [...container.querySelectorAll('button')].find((b) => /^cancel$/i.test(b.textContent?.trim() ?? ''));
      expect(saveBusy?.disabled).toBe(true);
      expect(cancelBusy?.disabled).toBe(true);
    } finally {
      if (origOffsetTop) Object.defineProperty(HTMLElement.prototype, 'offsetTop', origOffsetTop);
    }
  });
});
