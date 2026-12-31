// @vitest-environment happy-dom
import type { SoundCloudStreamFeedResult, SoundCloudTrack } from '@bitchord/shared/bridge';
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundCloudFollowingCards } from '@/components/music/SoundCloudFollowingCards';
import { SafeSoundCloudImage, streamTrackBadge } from '@/components/music/soundCloudStreamShared';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  formatSoundCloudTrackCount,
  getSoundCloudReposterActors,
  normalizeSoundCloudAlbumTitle,
  soundCloudTrackToMusicItem,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { soundCloudKeys, useSetSoundCloudFollow, useSetSoundCloudTrackRepost } from '@/data/soundcloud/queries';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import { soundCloudArtworkFallback } from '@/lib/artwork';
import { queryClient } from '@/lib/queryClient';
import { usePlayer } from '@/state/player';

function makeTrack(overrides: Partial<SoundCloudTrack> & { id: string; title: string }): SoundCloudTrack {
  return {
    artist: 'Artist',
    artistId: '10',
    artistAvatarUrl: 'https://i1.sndcdn.com/avatars-1-t500x500.jpg',
    artworkUrl: 'https://i1.sndcdn.com/artworks-1-t500x500.jpg',
    durationSec: 180,
    permalinkUrl: `https://soundcloud.com/artist/${overrides.id}`,
    genre: 'Electronic',
    playbackCount: 1000,
    snipped: false,
    ...overrides,
  };
}

describe('SoundCloud Stream fixes', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    queryClient.clear();
    usePlayer.setState({ nowPlaying: null, queue: [], index: -1, status: 'idle', shuffle: false });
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

  it('keeps stable activity-time page order, dedupes across pages, and merges freshest metadata in place', () => {
    const page1: SoundCloudStreamFeedResult = {
      tracks: [
        makeTrack({
          id: '2450081901',
          title: 'ZAMIN GERDE',
          releaseDate: '2026-10-01T00:00:00Z',
          lastModified: '2026-12-28T00:00:00Z',
          playbackCount: 100,
          artworkUrl: null,
        }),
        makeTrack({
          id: '2450081913',
          title: 'RAFT',
          releaseDate: '2026-09-01T00:00:00Z',
        }),
      ],
      playlists: [],
      trackActivity: {
        '2450081901': { kind: 'upload', by: 'A', byId: '1', at: '2026-12-29T12:00:00Z' },
        '2450081913': { kind: 'repost', by: 'B', byId: '2', byActors: [{ id: '2', name: 'B' }], at: '2026-12-29T11:00:00Z' },
      },
      nextHref: 'https://api-v2.soundcloud.com/stream?offset=35',
    };

    const page2: SoundCloudStreamFeedResult = {
      tracks: [
        // Duplicate of page 1 with fresher metadata
        makeTrack({
          id: '2450081901',
          title: 'ZAMIN GERDE',
          lastModified: '2026-12-29T00:00:00Z',
          playbackCount: 550,
          artworkUrl: 'https://i1.sndcdn.com/artworks-zg-t500x500.jpg',
        }),
        // Older activity timestamp but NEWER release date: must NOT jump above page 1!
        makeTrack({
          id: '999',
          title: 'Newer Release Older Repost',
          releaseDate: '2026-12-30T00:00:00Z',
        }),
      ],
      playlists: [],
      trackActivity: {
        '2450081901': { kind: 'upload', by: 'A', byId: '1', at: '2026-12-28T10:00:00Z' },
        '999': { kind: 'repost', by: 'C', byId: '3', byActors: [{ id: '3', name: 'C' }], at: '2026-12-28T09:00:00Z' },
      },
      nextHref: null,
    };

    const collected = collectSoundCloudStream([page1, page2], false);
    expect(collected.tracks.map((t) => t.id)).toEqual(['2450081901', '2450081913', '999']);
    expect(collected.tracks[0]?.playbackCount).toBe(550);
    expect(collected.tracks[0]?.artworkUrl).toBe('https://i1.sndcdn.com/artworks-zg-t500x500.jpg');
  });

  it('classifies Stream items disjointly and excludes self-reposts by user ID before display name', () => {
    const uploadAlsoReposted = {
      kind: 'upload' as const,
      by: 'Aminak',
      byId: '1',
      byActors: [{ id: '2', name: 'NoTsH' }],
      at: '2026-12-29T12:00:00Z',
    };
    const otherRepostSameNameAsMe = {
      kind: 'repost' as const,
      by: 'Mahan',
      byId: '999', // different user ID, same display name!
      byActors: [{ id: '999', name: 'Mahan' }],
      at: '2026-12-29T11:00:00Z',
    };
    const selfOnlyRepostRenamed = {
      kind: 'repost' as const,
      by: 'OldMahan',
      byId: '55', // same user ID, different display name!
      byActors: [{ id: '55', name: 'OldMahan' }],
      at: '2026-12-29T10:00:00Z',
    };

    expect(classifySoundCloudStreamItem(uploadAlsoReposted, 'Mahan', '55')).toBe('upload');
    expect(classifySoundCloudStreamItem(otherRepostSameNameAsMe, 'Mahan', '55')).toBe('repost');
    expect(classifySoundCloudStreamItem(selfOnlyRepostRenamed, 'Mahan', '55')).toBe('self-repost');
    expect(getSoundCloudReposterActors(otherRepostSameNameAsMe, 'Mahan', '55')).toEqual([{ id: '999', name: 'Mahan' }]);
    expect(getSoundCloudReposterActors(selfOnlyRepostRenamed, 'Mahan', '55')).toEqual([]);
  });

  it('strips fabricated "<Title> - Single" album values, preserves real albums, maps explicit, and formats 1 track', () => {
    expect(normalizeSoundCloudAlbumTitle('TANAFOR - Single', 'TANAFOR')).toBeNull();
    expect(normalizeSoundCloudAlbumTitle('Risk – Single', 'risk')).toBeNull();
    expect(normalizeSoundCloudAlbumTitle('Midnight Signals', 'Night Ride')).toBe('Midnight Signals');
    expect(formatSoundCloudTrackCount(1)).toBe('1 track');
    expect(formatSoundCloudTrackCount(4)).toBe('4 tracks');

    const explicitSingle = makeTrack({
      id: '7',
      title: 'TANAFOR',
      publisherMetadata: { albumTitle: 'TANAFOR – Single', explicit: true },
    });
    expect(soundCloudTrackToTrack(explicitSingle).album).toBeNull();
    expect(soundCloudTrackToTrack(explicitSingle).explicit).toBe(true);
    expect(soundCloudTrackToMusicItem(explicitSingle).explicit).toBe(true);
  });

  it('returns -large CDN fallback for t500x500 SoundCloud URLs and falls back gracefully in SafeSoundCloudImage', async () => {
    expect(soundCloudArtworkFallback('https://i1.sndcdn.com/artworks-abc-t500x500.jpg')).toBe(
      'https://i1.sndcdn.com/artworks-abc-large.jpg',
    );
    expect(soundCloudArtworkFallback('https://i1.sndcdn.com/artworks-abc-large.jpg')).toBeNull();
    expect(soundCloudArtworkFallback('https://lh3.googleusercontent.com/abc=w544-h544')).toBeNull();

    await act(async () => {
      root.render(
        <SafeSoundCloudImage
          src="https://i1.sndcdn.com/artworks-fail-t500x500.jpg"
          displayWidth={360}
          fallback={<span data-testid="fallback">FB</span>}
        />,
      );
    });

    const img1 = container.querySelector('img')!;
    expect(img1.getAttribute('src')).toBe('https://i1.sndcdn.com/artworks-fail-t500x500.jpg');

    await act(async () => {
      img1.dispatchEvent(new Event('error'));
    });
    const img2 = container.querySelector('img')!;
    expect(img2.getAttribute('src')).toBe('https://i1.sndcdn.com/artworks-fail-large.jpg');

    await act(async () => {
      img2.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('[data-testid="fallback"]')?.textContent).toBe('FB');
  });

  it('distinguishes NEW TRACK vs UPLOAD by age window and keeps cards free of nested interactive controls', async () => {
    const recentMs = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const oldMs = Date.now() - 60 * 24 * 60 * 60 * 1000;
    expect(streamTrackBadge('upload', recentMs)).toBe('NEW TRACK');
    expect(streamTrackBadge('upload', oldMs)).toBe('UPLOAD');
    expect(streamTrackBadge('repost', recentMs)).toBe('REPOSTED');

    queryClient.setQueryData(soundCloudAuthQueryKey, {
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '55', name: 'Mahan', handle: 'mahan', avatarUrl: null },
      problem: null,
    });
    queryClient.setQueryData(soundCloudKeys.libraryState, {
      likedTrackIds: [],
      repostedTrackIds: [],
      likedPlaylistIds: [],
      repostedPlaylistIds: [],
      followingIds: ['10'],
      ownedPlaylistIds: [],
    });

    const streamMock = {
      data: {
        pages: [
          {
            tracks: [makeTrack({ id: 't1', title: 'Fresh Song', snipped: true })],
            playlists: [],
            trackActivity: {
              t1: {
                kind: 'upload' as const,
                by: 'Artist',
                byId: '10',
                byActors: [{ id: '99', name: 'NoTsH' }],
                at: new Date(recentMs).toISOString(),
              },
            },
            nextHref: 'https://api-v2.soundcloud.com/stream?offset=35',
          },
        ],
        pageParams: [null],
      },
      hasNextPage: true,
      isFetching: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      isError: false,
      error: null,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    } as unknown as Parameters<typeof SoundCloudFollowingCards>[0]['stream'];

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home?chip=following&filter=uploads']}>
            <SoundCloudFollowingCards stream={streamMock} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Disjoint labels + '+' suffix matching Library Stream
    expect(container.textContent).toContain('All');
    expect(container.textContent).toContain('Uploads');
    expect(container.textContent).toContain('1+');
    expect(container.textContent).toContain('Reposts');
    expect(container.textContent).toContain('0+');
    expect(container.textContent).toContain('NEW TRACK');
    expect(container.textContent).toContain('Also reposted by NoTsH');
    expect(container.textContent).toContain('Preview 30s');

    // No nested links inside role="button"
    expect(container.querySelectorAll('[role="button"] a, button a').length).toBe(0);

    // Reposter link points to artist ID
    const reposterLink = [...container.querySelectorAll('a')].find((a) => a.textContent === 'NoTsH');
    expect(reposterLink?.getAttribute('href')).toBe('/soundcloud/artist/99');

    // See All preserves active filter
    const seeAll = [...container.querySelectorAll('a')].find((a) => a.textContent === 'See All');
    expect(seeAll?.getAttribute('href')).toBe('/soundcloud/stream?filter=uploads');
  });

  it('marks stream queries stale after repost and follow mutations', async () => {
    const callMock = vi.fn(async () => ({ ok: true }));
    queryClient.setQueryData(extensionQueryKey, {
      info: { version: '1.0.0', protocol: 1, browser: 'chromium', capabilities: ['soundcloud'] },
      bridge: { call: callMock, subscribe: () => () => {} },
    });
    queryClient.setQueryData(soundCloudKeys.streamFeed, { tracks: [], playlists: [] });
    queryClient.setQueryData(soundCloudKeys.streamFeedInfinite(35), { pages: [], pageParams: [] });

    function Harness() {
      const repost = useSetSoundCloudTrackRepost();
      const follow = useSetSoundCloudFollow();
      return (
        <>
          <button data-testid="repost" onClick={() => repost.mutate({ trackId: '1', reposted: true })} />
          <button data-testid="follow" onClick={() => follow.mutate({ userId: '2', following: true })} />
        </>
      );
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await act(async () => {
      (container.querySelector('[data-testid="repost"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(queryClient.getQueryState(soundCloudKeys.streamFeed)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(soundCloudKeys.streamFeedInfinite(35))?.isInvalidated).toBe(true);

    queryClient.setQueryData(soundCloudKeys.streamFeedInfinite(35), { pages: [], pageParams: [] });
    await act(async () => {
      (container.querySelector('[data-testid="follow"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(queryClient.getQueryState(soundCloudKeys.streamFeedInfinite(35))?.isInvalidated).toBe(true);
  });
});
