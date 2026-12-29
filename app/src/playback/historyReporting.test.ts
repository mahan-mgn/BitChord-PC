// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

const pings: string[] = [];
const scPlays: Array<{ trackId: string; contextUrn?: string | null }> = [];
const invalidatedKeys: unknown[] = [];
const ended = new Set<() => void>();
const audio: { currentTime: number; ended?: boolean } = { currentTime: 0, ended: false };
let restoredPlayback = false;
const player = create<{
  nowPlaying: { videoId: string } | null;
  status: string;
  queue?: Array<{ source?: { title: string; type: string; id?: string } }>;
  index?: number;
}>()(() => ({ nowPlaying: null, status: 'idle', queue: [], index: 0 }));

vi.mock('@/state/player', () => ({
  usePlayer: player,
  getAudio: () => audio,
  isRestoredPlayback: () => restoredPlayback,
  onTrackEnded: (listener: () => void) => {
    ended.add(listener);
    return () => ended.delete(listener);
  },
}));
const mockBridge = {
  call: async (method: string, params: Record<string, unknown>) => {
    if (method === 'soundcloud.recordPlay') {
      scPlays.push({
        trackId: String(params.trackId),
        contextUrn: (params.contextUrn as string | null | undefined) ?? null,
      });
      return { ok: true };
    }
    pings.push(String(params.url));
    return { status: 204 };
  },
};

vi.mock('@/extension/bridge', () => ({
  getBridge: () => mockBridge,
}));
vi.mock('@/extension/useExtension', () => ({ extensionQueryKey: ['extension'] }));
vi.mock('@/extension/useSoundCloudAuth', () => ({
  soundCloudAuthQueryKey: ['soundcloud', 'auth'],
  soundCloudSupported: () => true,
}));
vi.mock('@/extension/useYtAuth', () => ({ ensureYtAuth: async () => ({ signedIn: true }) }));
vi.mock('@/lib/queryClient', () => ({
  queryClient: {
    getQueryData: (key: unknown) =>
      Array.isArray(key) && key[0] === 'soundcloud'
        ? undefined
        : { info: { capabilities: ['yt.stats', 'soundcloud'] }, bridge: mockBridge },
    invalidateQueries: async (opts: { queryKey: unknown }) => {
      invalidatedKeys.push(opts.queryKey);
    },
  },
}));
vi.mock('youtubei.js/web', () => ({ Constants: { CLIENTS: { YTMUSIC: { VERSION: '1.0' } } } }));
vi.mock('./youtube/innertube', () => ({
  getSignedInnertube: async () => ({
    session: { player: { signature_timestamp: 1 }, context: { client: { hl: 'en', gl: 'US', visitorData: 'v' } } },
    actions: {
      execute: async () => ({
        data: {
          playbackTracking: {
            videostatsPlaybackUrl: { baseUrl: 'https://s.youtube.com/api/stats/playback' },
            videostatsWatchtimeUrl: { baseUrl: 'https://s.youtube.com/api/stats/watchtime' },
          },
        },
      }),
    },
  }),
}));

const { startHistoryReporting } = await import('./historyReporting');
const playbacks = () => pings.filter((u) => u.includes('/playback')).length;

describe('history reporting', () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
    pings.length = 0;
    scPlays.length = 0;
    invalidatedKeys.length = 0;
    audio.currentTime = 0;
    audio.ended = false;
    restoredPlayback = false;
    player.setState({ nowPlaying: null, status: 'idle', queue: [], index: 0 });
  });

  it('closes a play that ran to its end, so a repeat-one loop is a new play', async () => {
    stop = startHistoryReporting();
    player.setState({ nowPlaying: { videoId: 'abcdefghijk' }, status: 'playing' });
    await vi.waitFor(() => expect(playbacks()).toBe(1));

    audio.currentTime = 212;
    ended.forEach((listener) => listener());
    await vi.waitFor(() => expect(pings.some((u) => u.includes('/watchtime') && u.includes('final=1') && u.includes('et=212'))).toBe(true));

    // Repeat one: the same video starts over.
    audio.currentTime = 0;
    player.setState({ status: 'buffering' });
    player.setState({ status: 'playing' });
    await vi.waitFor(() => expect(playbacks()).toBe(2));
  });

  it('does not register a duplicate play when the audio element already ended while advancing', async () => {
    vi.useFakeTimers();
    try {
      stop = startHistoryReporting();
      player.setState({ nowPlaying: { videoId: 'abcdefghijk' }, status: 'playing' });
      await vi.advanceTimersByTimeAsync(100);
      expect(playbacks()).toBe(1);

      audio.currentTime = 212;
      audio.ended = true;
      ended.forEach((listener) => listener());
      await vi.advanceTimersByTimeAsync(11_000);

      expect(playbacks()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not re-register a restored track when resumed from saved playback or sync', async () => {
    restoredPlayback = true;
    stop = startHistoryReporting();
    player.setState({ nowPlaying: { videoId: 'abcdefghijk' }, status: 'playing' });
    await Promise.resolve();
    await Promise.resolve();
    expect(playbacks()).toBe(0);
  });

  it('records SoundCloud plays after 1s threshold with playlist context and invalidates history', async () => {
    vi.useFakeTimers();
    try {
      stop = startHistoryReporting();
      player.setState({
        nowPlaying: { videoId: 'src:soundcloud::2054032840' },
        status: 'playing',
        queue: [{ source: { title: 'My Mix', type: 'playlist', id: 'soundcloud:987654' } }],
        index: 0,
      });

      // Not yet recorded before 1 second
      await vi.advanceTimersByTimeAsync(500);
      expect(scPlays).toHaveLength(0);

      // Recorded after 1 second
      await vi.advanceTimersByTimeAsync(600);
      expect(scPlays).toEqual([{ trackId: '2054032840', contextUrn: 'soundcloud:playlists:987654' }]);

      // History query invalidated ~1.5s later
      await vi.advanceTimersByTimeAsync(1_600);
      expect(invalidatedKeys).toContainEqual(['soundcloud', 'library', 'history']);

      // Repeat-one triggers a new play
      audio.currentTime = 0;
      ended.forEach((listener) => listener());
      player.setState({ status: 'buffering' });
      player.setState({ status: 'playing' });
      await vi.advanceTimersByTimeAsync(1_100);
      expect(scPlays).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips SoundCloud recording if paused before 1s or restored from saved playback', async () => {
    vi.useFakeTimers();
    try {
      stop = startHistoryReporting();
      player.setState({
        nowPlaying: { videoId: 'src:soundcloud::111222' },
        status: 'playing',
      });
      await vi.advanceTimersByTimeAsync(400);
      player.setState({ status: 'paused' });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(scPlays).toHaveLength(0);

      restoredPlayback = true;
      player.setState({ nowPlaying: { videoId: 'src:soundcloud::333444' }, status: 'playing' });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(scPlays).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
