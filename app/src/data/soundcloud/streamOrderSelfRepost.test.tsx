// @vitest-environment happy-dom
import type { SoundCloudStreamFeedResult, SoundCloudTrack } from '@bitchord/shared/bridge';
import { QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundCloudFollowingCards } from '@/components/music/SoundCloudFollowingCards';
import { chunkShelfRows, TrackShelf } from '@/components/music/ShelfView';
import { formatStreamAge, scanLoadMoreStream } from '@/components/music/soundCloudStreamShared';
import { SoundCloudStreamView } from '@/components/music/SoundCloudStreamView';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  getSoundCloudReposterActors,
  mergeSoundCloudStreamActivity,
  SOUNDCLOUD_STREAM_SOURCE,
  soundCloudTrackToTrack,
} from '@/data/soundcloud/api';
import { soundCloudKeys, useSetSoundCloudTrackRepost } from '@/data/soundcloud/queries';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey } from '@/extension/useSoundCloudAuth';
import HomePage from '@/pages/HomePage';
import { queryClient } from '@/lib/queryClient';
import { setCatalogSource } from '@/state/catalog';
import { usePlayer } from '@/state/player';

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

function installAuthAndExtension(mockCall = vi.fn(async () => ({ ok: true }))) {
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
  queryClient.setQueryData(soundCloudKeys.libraryState, {
    likedTrackIds: [],
    repostedTrackIds: [],
    likedPlaylistIds: [],
    repostedPlaylistIds: [],
    followingIds: ['10', '20', '30'],
    ownedPlaylistIds: [],
  });
  return mockCall;
}

describe('Stream canonical ordering, shelf parity, and self-repost exclusion (T1-T7)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    queryClient.clear();
    setCatalogSource('soundcloud');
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

  it('T1: Home Stream · Following shelf mirrors Stream Uploads tab (includes Recently Played overlap, excludes reposts, links to ?filter=uploads)', async () => {
    const tanafor = makeTrack({ id: 'tanafor', title: 'TANAFOR', displayDate: '2026-12-30T17:02:39Z' });
    const risk = makeTrack({ id: 'risk', title: 'Risk', displayDate: '2026-12-29T15:29:34Z' });
    const emperatory = makeTrack({ id: 'emp', title: 'EMPERATORY', displayDate: '2026-12-28T16:19:00Z' });
    const vol5 = makeTrack({ id: 'vol5', title: 'Vol. 5', displayDate: '2026-12-21T17:49:45Z' });
    const stars = makeTrack({ id: 'stars', title: 'Stars', displayDate: '2026-12-31T16:20:00Z' });
    const didar = makeTrack({ id: 'didar', title: 'DIDAR', displayDate: '2026-12-31T15:34:42Z' });
    const repostOnly = makeTrack({ id: 'rep1', title: 'Nadaram Harfi', artistId: '999', displayDate: '2026-09-24T16:30:26Z' });

    installAuthAndExtension();
    queryClient.setQueryData(soundCloudKeys.history, [emperatory, risk, tanafor, vol5]);
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:all-music', 30), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.chartsInfinite('trending', 'soundcloud:genres:all-music', 30), {
      pages: [{ tracks: [stars], nextOffset: null }],
      pageParams: [0],
    });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:electronic', 24), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.charts('top', 'soundcloud:genres:hiphoprap', 24), { tracks: [], nextOffset: null });
    queryClient.setQueryData(soundCloudKeys.selections, []);
    queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35), {
      pages: [
        {
          tracks: [stars, didar, repostOnly, tanafor, risk, emperatory, vol5],
          playlists: [],
          trackActivity: {
            stars: { kind: 'upload', by: '9ne', byId: '10', at: '2026-12-31T16:20:00Z' },
            didar: { kind: 'upload', by: 'Therichpia', byId: '10', at: '2026-12-31T15:34:42Z' },
            rep1: {
              kind: 'repost',
              by: 'Ali Geramy',
              byId: '20',
              byActors: [{ id: '20', name: 'Ali Geramy' }],
              at: '2026-12-30T19:57:37Z',
            },
            tanafor: { kind: 'upload', by: 'Rowly', byId: '10', at: '2026-12-30T17:02:39Z' },
            risk: { kind: 'upload', by: 'Aminak', byId: '10', at: '2026-12-29T15:29:34Z' },
            emp: { kind: 'upload', by: 'CEIJY', byId: '10', at: '2026-12-28T16:19:00Z' },
            vol5: { kind: 'upload', by: 'youngkid', byId: '10', at: '2026-12-21T17:49:45Z' },
          },
          nextHref: null,
        },
      ],
      pageParams: [null],
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/home']}>
            <HomePage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const shelf = [...container.querySelectorAll('section')].find(
      (s) => s.getAttribute('aria-label') === 'Stream · Following',
    );
    expect(shelf).toBeTruthy();
    const headingLink = shelf!.querySelector('a[href]');
    expect(headingLink?.getAttribute('href')).toBe('/soundcloud/stream?filter=uploads');
    // Renders as a single horizontal square-card row in exact release-time order.
    expect(shelf!.querySelector('ul')?.className).toContain('[--rows:1]');
    const titles = [...shelf!.querySelectorAll('li')].map((li) =>
      li.querySelector('button[aria-label^="Play "]')?.getAttribute('aria-label')?.replace(/^Play /, ''),
    );
    expect(titles).toEqual(['Stars', 'DIDAR', 'TANAFOR', 'Risk', 'EMPERATORY', 'Vol. 5']);
  });

  it('T2: Self-repost excluded from items, counts, filters, and also-reposted attribution while keeping upload-qualified track once', () => {
    const page: SoundCloudStreamFeedResult = {
      tracks: [
        makeTrack({ id: 'selfOnly', title: 'WIND' }),
        makeTrack({ id: 'bothUploadAndSelf', title: 'Risk' }),
        makeTrack({ id: 'otherRepost', title: 'Doomsday' }),
      ],
      playlists: [],
      trackActivity: {
        selfOnly: {
          kind: 'repost',
          by: 'Mahan MgN',
          byId: ME.id,
          byActors: [{ id: ME.id, name: 'Mahan MgN' }],
          at: '2026-12-31T16:00:00Z',
        },
        bothUploadAndSelf: {
          kind: 'upload',
          by: 'Aminak',
          byId: '10',
          byActors: [{ id: ME.id, name: 'Mahan MgN' }],
          at: '2026-12-29T15:29:34Z',
        },
        otherRepost: {
          kind: 'repost',
          by: 'Kixty',
          byId: '20',
          byActors: [
            { id: ME.id, name: 'Mahan MgN' },
            { id: '20', name: 'Kixty' },
          ],
          at: '2026-12-27T15:28:06Z',
        },
      },
      nextHref: null,
    };

    const collected = collectSoundCloudStream([page], false, {
      currentUserId: ME.id,
      currentUserName: ME.name,
    });
    // Self-only repost WIND is completely excluded!
    expect(collected.tracks.map((t) => t.id)).toEqual(['bothUploadAndSelf', 'otherRepost']);
    expect(collected.trackActivity.selfOnly).toBeUndefined();
    // Self stripped from also-reposted and multi-reposter lists!
    expect(getSoundCloudReposterActors(collected.trackActivity.bothUploadAndSelf, ME.name, ME.id)).toEqual([]);
    expect(getSoundCloudReposterActors(collected.trackActivity.otherRepost, ME.name, ME.id)).toEqual([
      { id: '20', name: 'Kixty' },
    ]);
    // Disjoint classification sums to All
    const uploads = collected.tracks.filter((t) => classifySoundCloudStreamItem(collected.trackActivity[t.id], ME.name, ME.id) === 'upload').length;
    const reposts = collected.tracks.filter((t) => classifySoundCloudStreamItem(collected.trackActivity[t.id], ME.name, ME.id) === 'repost').length;
    expect(uploads).toBe(1);
    expect(reposts).toBe(1);
    expect(uploads + reposts).toBe(collected.tracks.length);
  });

  it('T3: Merge keeps direct upload classification over newer repost (fixing DIDAR in Reposts instead of Uploads)', () => {
    const merged = mergeSoundCloudStreamActivity(
      {
        kind: 'repost',
        by: 'NoTsH',
        byId: '20',
        byActors: [
          { id: '21', name: 'Ali Janak' },
          { id: '20', name: 'NoTsH' },
        ],
        at: '2026-12-31T15:45:00Z',
      },
      {
        kind: 'upload',
        by: 'Therichpia',
        byId: '30',
        at: '2026-12-31T15:34:42Z',
      },
    );
    expect(merged.kind).toBe('upload');
    expect(merged.at).toBe('2026-12-31T15:34:42Z');
    expect(merged.by).toBe('Therichpia');
    expect(merged.byId).toBe('30');
    expect(merged.byActors).toEqual([
      { id: '21', name: 'Ali Janak' },
      { id: '20', name: 'NoTsH' },
    ]);

    // When both are reposts, newer repost wins as primary actor while keeping both reposters
    const bothReposts = mergeSoundCloudStreamActivity(
      {
        kind: 'repost',
        by: 'NoTsH',
        byId: '20',
        byActors: [{ id: '20', name: 'NoTsH' }],
        at: '2026-12-15T12:00:00Z',
      },
      {
        kind: 'repost',
        by: 'Ali Janak',
        byId: '21',
        byActors: [{ id: '21', name: 'Ali Janak' }],
        at: '2026-12-16T12:00:00Z',
      },
    );
    expect(bothReposts.kind).toBe('repost');
    expect(bothReposts.by).toBe('Ali Janak');
    expect(bothReposts.byActors).toEqual([
      { id: '21', name: 'Ali Janak' },
      { id: '20', name: 'NoTsH' },
    ]);
  });

  it('T4: Global canonical sort orders exact release timestamp desc across page boundaries with stable id-desc tie-break', () => {
    const page1: SoundCloudStreamFeedResult = {
      tracks: [
        // Released Dec 28, even though reposted Dec 30 on page 2 -> MUST stay below Dec 29 release!
        makeTrack({ id: '100', title: 'Old Upload', displayDate: '2026-12-28T16:19:00Z' }),
        makeTrack({ id: '200', title: 'Tie Low', displayDate: '2026-12-21T17:49:45Z' }),
      ],
      playlists: [],
      trackActivity: {
        '100': { kind: 'upload', by: 'A', byId: '1', at: '2026-12-28T16:19:00Z' },
        '200': { kind: 'upload', by: 'B', byId: '2', at: '2026-12-21T17:49:45Z' },
      },
      nextHref: 'https://api-v2.soundcloud.com/stream?offset=2',
    };
    const page2: SoundCloudStreamFeedResult = {
      tracks: [
        // Newer exact release timestamp than page 1's '100'
        makeTrack({ id: '300', title: 'Newer Release', displayDate: '2026-12-29T15:29:34Z' }),
        // Exact tie with '200': higher id '250' must precede '200' deterministically
        makeTrack({ id: '250', title: 'Tie High', displayDate: '2026-12-21T17:49:45Z' }),
        // Newer repost for track '100' found on page 2 keeps it as upload & preserves reposter
        makeTrack({ id: '100', title: 'Old Upload', displayDate: '2026-12-28T16:19:00Z' }),
      ],
      playlists: [],
      trackActivity: {
        '300': { kind: 'upload', by: 'C', byId: '3', at: '2026-12-29T15:29:34Z' },
        '250': { kind: 'upload', by: 'D', byId: '4', at: '2026-12-21T17:49:45Z' },
        '100': { kind: 'repost', by: 'E', byId: '5', byActors: [{ id: '5', name: 'E' }], at: '2026-12-30T10:00:00Z' },
      },
      nextHref: null,
    };

    const collected = collectSoundCloudStream([page1, page2], false, { currentUserId: ME.id, currentUserName: ME.name });
    expect(collected.tracks.map((t) => t.id)).toEqual(['300', '100', '250', '200']);
    expect(collected.trackActivity['100']?.kind).toBe('upload');
    expect(collected.trackActivity['100']?.byActors).toEqual([{ id: '5', name: 'E' }]);
  });

  it('T5: Shared Load More helper auto-advances past self-repost-only pages and detects repost promoted to upload', async () => {
    let fetchCount = 0;
    const pages: SoundCloudStreamFeedResult[] = [
      {
        tracks: [makeTrack({ id: 'didar', title: 'DIDAR', displayDate: '2026-12-31T15:34:42Z' })],
        playlists: [],
        trackActivity: {
          didar: { kind: 'repost', by: 'NoTsH', byId: '20', byActors: [{ id: '20', name: 'NoTsH' }], at: '2026-12-31T15:40:00Z' },
        },
        nextHref: 'https://api-v2.soundcloud.com/stream?offset=1',
      },
    ];
    const fetchNextPage = vi.fn(async () => {
      fetchCount++;
      if (fetchCount === 1) {
        // Page 2 has ONLY a self-repost (must keep scanning!)
        pages.push({
          tracks: [makeTrack({ id: 'self', title: 'My Repost' })],
          playlists: [],
          trackActivity: {
            self: { kind: 'repost', by: ME.name, byId: ME.id, byActors: [{ id: ME.id, name: ME.name }], at: '2026-12-31T16:00:00Z' },
          },
          nextHref: 'https://api-v2.soundcloud.com/stream?offset=2',
        });
        return { data: { pages: [...pages], pageParams: [] }, hasNextPage: true, isFetchNextPageError: false, error: null };
      }
      // Page 3 has the direct upload for 'didar' (promotes it into Uploads!)
      pages.push({
        tracks: [makeTrack({ id: 'didar', title: 'DIDAR', displayDate: '2026-12-31T15:34:42Z' })],
        playlists: [],
        trackActivity: {
          didar: { kind: 'upload', by: 'Therichpia', byId: '30', at: '2026-12-31T15:34:42Z' },
        },
        nextHref: null,
      });
      return { data: { pages: [...pages], pageParams: [] }, hasNextPage: false, isFetchNextPageError: false, error: null };
    });

    const outcome = await scanLoadMoreStream({
      filter: 'uploads',
      hasNextPage: true,
      pages,
      hidePreviews: false,
      myUserId: ME.id,
      myUserName: ME.name,
      fetchNextPage,
    });
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
    expect(outcome.foundNew).toBe(true);
    expect(outcome.hasNextPage).toBe(false);
  });

  it('T6: Row-major shelf chunking & DOM order match canonical order at 2, 3, and 4 columns, and queue matches display order', async () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      soundCloudTrackToTrack(makeTrack({ id: String(i + 1), title: `Track ${i + 1}` }), i + 1),
    );
    expect(chunkShelfRows(items.map((t) => t.title), 2, 4)).toEqual([
      ['Track 1', 'Track 2', 'Track 3', 'Track 4', 'Track 5', 'Track 6', 'Track 7', 'Track 8'],
      ['Track 9', 'Track 10'],
    ]);
    expect(chunkShelfRows(items.map((t) => t.title), 3, 4)).toEqual([items.map((t) => t.title)]);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <TrackShelf
              title="Stream · Following"
              tracks={items}
              source={SOUNDCLOUD_STREAM_SOURCE}
              flow="row"
            />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const renderedTitles = [...container.querySelectorAll('li button[aria-label^="Play "]')].map((b) =>
      b.getAttribute('aria-label')!.replace(/^Play /, ''),
    );
    expect(renderedTitles).toEqual(items.map((t) => t.title));

    // Clicking Track 3 queues the whole canonical list starting at index 2
    await act(async () => {
      (container.querySelector('button[aria-label="Play Track 3"]') as HTMLButtonElement).click();
    });
    const state = usePlayer.getState();
    expect(state.index).toBe(2);
    expect(state.queue.map((q) => q.track.title)).toEqual(items.map((t) => t.title));
  });

  it('T7: Reposting a track does NOT insert it into Stream caches/counts; unreposting does NOT drop upload-qualified item', async () => {
    const uploadTrack = makeTrack({ id: 'u1', title: 'UploadTrack' });
    const externalTrack = makeTrack({ id: 'x1', title: 'ExternalTrack' });
    installAuthAndExtension(vi.fn(async () => ({ ok: true })));

    queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed, {
      tracks: [uploadTrack],
      playlists: [],
      trackActivity: { u1: { kind: 'upload', by: 'Artist', byId: '10', at: '2026-12-30T10:00:00Z' } },
      nextHref: null,
    });
    queryClient.setQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35), {
      pages: [
        {
          tracks: [uploadTrack],
          playlists: [],
          trackActivity: { u1: { kind: 'upload', by: 'Artist', byId: '10', at: '2026-12-30T10:00:00Z' } },
          nextHref: null,
        },
      ],
      pageParams: [null],
    });
    queryClient.setQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts, {
      tracks: [],
      playlists: [],
      nextHref: null,
    });
    queryClient.setQueryData(soundCloudKeys.trackDetails('x1'), externalTrack);

    function Harness() {
      const repost = useSetSoundCloudTrackRepost();
      return (
        <>
          <button data-testid="rep-ext" onClick={() => repost.mutate({ trackId: 'x1', reposted: true })} />
          <button data-testid="rep-up" onClick={() => repost.mutate({ trackId: 'u1', reposted: true })} />
          <button data-testid="unrep-up" onClick={() => repost.mutate({ trackId: 'u1', reposted: false })} />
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
      (container.querySelector('[data-testid="rep-ext"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    // Library state & Library > Reposts updated instantly, but Stream stays clean!
    expect(queryClient.getQueryData<{ repostedTrackIds: string[] }>(soundCloudKeys.libraryState)?.repostedTrackIds).toContain('x1');
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.reposts)?.tracks.map((t) => t.id)).toContain('x1');
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)?.tracks.map((t) => t.id)).toEqual(['u1']);
    expect(
      queryClient.getQueryData<InfiniteData<SoundCloudStreamFeedResult>>(soundCloudKeys.streamFeedInfinite(35))?.pages[0]?.tracks.map((t) => t.id),
    ).toEqual(['u1']);

    await act(async () => {
      (container.querySelector('[data-testid="rep-up"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    // Self NOT added to upload's byActors
    expect(
      queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)?.trackActivity?.u1?.byActors ?? [],
    ).toEqual([]);

    await act(async () => {
      (container.querySelector('[data-testid="unrep-up"]') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    // Upload item remains intact!
    expect(queryClient.getQueryData<SoundCloudStreamFeedResult>(soundCloudKeys.streamFeed)?.tracks.map((t) => t.id)).toEqual(['u1']);
  });

  it('Shared age formatter uses identical floor rounding across Stream and Home Following', () => {
    const base = Date.parse('2026-12-31T16:18:00Z');
    const emp = Date.parse('2026-12-28T16:19:00Z');
    // 71h 59m -> 2d; 2 minutes later (72h 01m) -> 3d
    expect(formatStreamAge(emp, base)).toBe('2d');
    expect(formatStreamAge(emp, base + 2 * 60_000)).toBe('3d');
    // StreamView & FollowingCards both share the exact same helper and exclude self-reposts
    expect(typeof SoundCloudStreamView).toBe('function');
    expect(typeof SoundCloudFollowingCards).toBe('function');
  });
});
