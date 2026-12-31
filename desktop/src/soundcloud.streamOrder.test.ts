import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateSession, streamFeed } from '../../extension/lib/soundcloud';

const TEST_CLIENT_ID = '7TU25ksePHAUljYcNwlDpH2HcSuW6ILQ';
const TEST_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function installMockBrowser() {
  const storageData: Record<string, unknown> = {
    'soundcloud.connected': true,
    'soundcloud.clientId': { value: TEST_CLIENT_ID, fetchedAt: Date.now() },
  };
  (globalThis as Record<string, unknown>).browser = {
    runtime: {
      getUserAgent: () => TEST_UA,
    },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: storageData[key] })),
        set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageData, obj)),
        remove: vi.fn(async (key: string) => {
          delete storageData[key];
        }),
      },
    },
    cookies: {
      get: vi.fn(async () => ({ name: 'oauth_token', value: 'test-token', domain: '.soundcloud.com' })),
      getAll: vi.fn(async () => [{ name: 'oauth_token', value: 'test-token', domain: '.soundcloud.com' }]),
    },
    declarativeNetRequest: {
      updateDynamicRules: vi.fn(async () => {}),
      updateSessionRules: vi.fn(async () => {}),
    },
  };
}

describe('streamFeed self-repost exclusion, newest-activity merge, and cursor advancement', () => {
  beforeEach(() => {
    installMockBrowser();
    invalidateSession();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('drops self-repost entries before merge, keeps upload/other repost once, and never includes self in byActors', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan MgN' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              // Self-only repost: must be dropped completely
              {
                type: 'track-repost',
                created_at: '2026-12-31T16:00:00Z',
                user: { id: 55, username: 'Mahan MgN' },
                track: { id: 9001, title: 'WIND', duration: 150000, user: { id: 77, username: 'Dorcci' } },
              },
              // Self repost + followed upload: upload stays, self NOT in byActors
              {
                type: 'track-repost',
                created_at: '2026-12-31T15:00:00Z',
                user: { id: 55, username: 'Mahan MgN' },
                track: { id: 9002, title: 'Risk', duration: 129000, user: { id: 1, username: 'Aminak' } },
              },
              {
                type: 'track',
                created_at: '2026-12-29T15:29:34Z',
                user: { id: 1, username: 'Aminak' },
                track: { id: 9002, title: 'Risk', duration: 129000, user: { id: 1, username: 'Aminak' } },
              },
              // Another user with SAME display name but different ID: MUST be kept!
              {
                type: 'track-repost',
                created_at: '2026-12-28T10:00:00Z',
                user: { id: 999, username: 'Mahan MgN' },
                track: { id: 9003, title: 'Same Name Other ID', duration: 140000, user: { id: 2, username: 'Artist2' } },
              },
            ],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const feed = await streamFeed(35);
    expect(feed.tracks.map((t) => t.id)).toEqual(['9002', '9003']);
    expect(feed.trackActivity?.['9001']).toBeUndefined();
    expect(feed.trackActivity?.['9002']).toEqual({
      kind: 'upload',
      by: 'Aminak',
      byId: '1',
      at: '2026-12-29T15:29:34Z',
    });
    expect(feed.trackActivity?.['9003']).toEqual({
      kind: 'repost',
      by: 'Mahan MgN',
      byId: '999',
      byList: ['Mahan MgN'],
      byActors: [{ id: '999', name: 'Mahan MgN' }],
      at: '2026-12-28T10:00:00Z',
    });
  });

  it('keeps direct upload classification when followed artists repost a newer upload (DIDAR / ZAMIN GERDE case)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan MgN' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track-repost',
                created_at: '2026-12-31T15:40:00Z',
                user: { id: 20, username: 'NoTsH' },
                track: { id: 2450081901, title: 'DIDAR', duration: 172000, user: { id: 30, username: 'Therichpia' } },
              },
              {
                type: 'track-repost',
                created_at: '2026-12-31T15:45:00Z',
                user: { id: 21, username: 'Ali Janak' },
                track: { id: 2450081901, title: 'DIDAR', duration: 172000, user: { id: 30, username: 'Therichpia' } },
              },
              {
                type: 'track',
                created_at: '2026-12-31T15:34:42Z',
                user: { id: 30, username: 'Therichpia' },
                track: { id: 2450081901, title: 'DIDAR', duration: 172000, user: { id: 30, username: 'Therichpia' } },
              },
            ],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const feed = await streamFeed(35);
    expect(feed.tracks).toHaveLength(1);
    expect(feed.trackActivity?.['2450081901']).toEqual({
      kind: 'upload',
      by: 'Therichpia',
      byId: '30',
      byList: ['Ali Janak', 'NoTsH'],
      byActors: [
        { id: '21', name: 'Ali Janak' },
        { id: '20', name: 'NoTsH' },
      ],
      at: '2026-12-31T15:34:42Z',
    });
  });

  it('advances cursor past a self-repost-only page so streamFeed never stalls or returns empty prematurely', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan MgN' }), { status: 200 });
      if (u.pathname === '/stream' && !u.searchParams.get('offset')) {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track-repost',
                created_at: '2026-12-31T16:00:00Z',
                user: { id: 55, username: 'Mahan MgN' },
                track: { id: 1, title: 'SelfOnly1', duration: 120000, user: { id: 8, username: 'A' } },
              },
            ],
            next_href: 'https://api-v2.soundcloud.com/stream?offset=1&limit=2',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/stream' && u.searchParams.get('offset') === '1') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track',
                created_at: '2026-12-30T10:00:00Z',
                user: { id: 9, username: 'B' },
                track: { id: 2, title: 'RealTrack1', duration: 120000, user: { id: 9, username: 'B' } },
              },
              {
                type: 'track',
                created_at: '2026-12-29T10:00:00Z',
                user: { id: 9, username: 'B' },
                track: { id: 3, title: 'RealTrack2', duration: 120000, user: { id: 9, username: 'B' } },
              },
            ],
            next_href: 'https://api-v2.soundcloud.com/stream?offset=3&limit=2',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const feed = await streamFeed(2);
    expect(feed.tracks.map((t) => t.id)).toEqual(['2', '3']);
    expect(feed.nextHref).toBe('https://api-v2.soundcloud.com/stream?offset=3&limit=2');
  });
});
