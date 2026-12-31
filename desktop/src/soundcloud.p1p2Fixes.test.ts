import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateSession, promoteFollowedActivityMeta, streamFeed } from '../../extension/lib/soundcloud';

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

describe('desktop/extension P1-1 & P2-5 regression tests', () => {
  beforeEach(() => {
    installMockBrowser();
    invalidateSession();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('P1-1 (extension): streamFeed classifies 420 and M&M as upload immediately on repost page when uploader is followed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan MgN' }), { status: 200 });
      if (u.pathname === '/users/55/followings/ids') {
        return new Response(JSON.stringify({ collection: [501, 502, 20, 21, 22], next_href: null }), { status: 200 });
      }
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              // 420 (King Reverse, id 501 — followed) arrives ONLY as repost by NoTsH
              {
                type: 'track-repost',
                created_at: '2026-12-10T10:00:00Z',
                user: { id: 20, username: 'NoTsH' },
                track: { id: 2424680277, title: '420', duration: 150000, user: { id: 501, username: 'King Reverse' } },
              },
              // M&M (Mvshreghi, id 502 — followed) arrives ONLY as repost by paablow
              {
                type: 'track-repost',
                created_at: '2026-12-09T10:00:00Z',
                user: { id: 21, username: 'paablow' },
                track: { id: 2407769415, title: 'M&M', duration: 160000, user: { id: 502, username: 'Mvshreghi' } },
              },
              // Nadaram Harfi (Payfun, id 999 — NOT followed) stays repost
              {
                type: 'track-repost',
                created_at: '2026-12-30T15:00:00Z',
                user: { id: 22, username: 'Ali Geramy' },
                track: { id: 2402235891, title: 'Nadaram Harfi', duration: 138000, user: { id: 999, username: 'Payfun' } },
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
    expect(feed.trackActivity?.['2424680277']?.kind).toBe('upload');
    expect(feed.trackActivity?.['2424680277']?.byActors).toEqual([{ id: '20', name: 'NoTsH' }]);
    expect(feed.trackActivity?.['2407769415']?.kind).toBe('upload');
    expect(feed.trackActivity?.['2407769415']?.byActors).toEqual([{ id: '21', name: 'paablow' }]);
    expect(feed.trackActivity?.['2402235891']?.kind).toBe('repost');
    expect(feed.trackActivity?.['2402235891']?.byActors).toEqual([{ id: '22', name: 'Ali Geramy' }]);
  });

  it('P1-1 (helper): promoteFollowedActivityMeta only promotes followed uploaders and preserves reposters', () => {
    const repostMeta = { kind: 'repost' as const, by: 'NoTsH', byId: '20', at: '2026-12-10T10:00:00Z' };
    const promoted = promoteFollowedActivityMeta(repostMeta, '501', new Set(['501']));
    expect(promoted.kind).toBe('upload');
    expect(promoted.byActors).toEqual([{ id: '20', name: 'NoTsH' }]);

    const untouched = promoteFollowedActivityMeta(repostMeta, '999', new Set(['501']));
    expect(untouched.kind).toBe('repost');
  });
});

vi.mock('electron', () => {
  const onceListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const mockWin = {
    isDestroyed: () => false,
    destroy: () => {},
    on: vi.fn(),
    loadURL: vi.fn(async () => {
      const fns = onceListeners.get('did-finish-load') ?? [];
      onceListeners.delete('did-finish-load');
      for (const fn of fns) fn();
    }),
    webContents: {
      getURL: () => 'https://soundcloud.com/',
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      once: vi.fn((ev: string, fn: (...args: unknown[]) => void) => {
        const list = onceListeners.get(ev) ?? [];
        list.push(fn);
        onceListeners.set(ev, list);
      }),
      removeListener: vi.fn(),
      executeJavaScript: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 120));
        return { status: 200, body: '{}' };
      }),
    },
  };
  return {
    BrowserWindow: class {
      isDestroyed = mockWin.isDestroyed;
      destroy = mockWin.destroy;
      on = mockWin.on;
      loadURL = mockWin.loadURL;
      webContents = mockWin.webContents;
    },
    session: {
      defaultSession: {
        cookies: {
          get: vi.fn(async () => []),
          on: vi.fn(),
          removeListener: vi.fn(),
          flushStore: vi.fn(async () => {}),
        },
      },
    },
  };
});

describe('desktop writeQueue timeout budget (P2-5)', () => {
  it('aborts queued write with abortedBeforeSend when budget expires waiting behind a busy write', async () => {
    const mod = await import('./soundcloudBridge');
    const first = mod.executeSoundCloudWebRequest({
      method: 'PUT',
      url: 'https://api-v2.soundcloud.com/me/track_likes/tracks/1',
      headers: {},
      timeoutMs: 5_000,
    });
    const second = mod.executeSoundCloudWebRequest({
      method: 'PUT',
      url: 'https://api-v2.soundcloud.com/me/track_likes/tracks/2',
      headers: {},
      timeoutMs: 30,
    });

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1?.status).toBe(200);
    expect(r2).toEqual({ status: 0, body: '', abortedBeforeSend: true });
    expect(mod.DEFAULT_WRITE_BUDGET_MS).toBe(45_000);
  });
});
