import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCookieWatcher } from '../../extension/lib/dispatch';
import {
  authState,
  createPlaylist,
  invalidateSession,
  isAllowedTranscodingUrl,
  parseAllowedApiUrl,
  postComment,
  setWebRequestExecutor,
  SoundCloudAuthError,
  SoundCloudOutcomeUnknownError,
  stream,
  updatePlaylistTracks,
} from '../../extension/lib/soundcloud';

const TEST_CLIENT_ID = '7TU25ksePHAUljYcNwlDpH2HcSuW6ILQ';
const TEST_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function installMockBrowser(initialToken: string | null = 'token-account-a') {
  const storageData: Record<string, unknown> = {
    'soundcloud.connected': true,
    'soundcloud.clientId': { value: TEST_CLIENT_ID, fetchedAt: Date.now() },
    ...(initialToken ? { 'soundcloud.oauthToken': initialToken } : {}),
  };
  let cookieToken: string | null = initialToken;
  (globalThis as Record<string, unknown>).browser = {
    runtime: { getUserAgent: () => TEST_UA },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: storageData[key] })),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(storageData, obj);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete storageData[k];
        }),
      },
    },
    cookies: {
      get: vi.fn(async ({ name }: { name: string }) =>
        name === 'oauth_token' && cookieToken ? { value: cookieToken, name, domain: '.soundcloud.com' } : null,
      ),
      getAll: vi.fn(async ({ name }: { name?: string }) =>
        name === 'oauth_token' && cookieToken ? [{ value: cookieToken, name: 'oauth_token', domain: '.soundcloud.com' }] : [],
      ),
    },
    declarativeNetRequest: {
      updateSessionRules: vi.fn(async () => undefined),
    },
  };
  return {
    storageData,
    setCookie(next: string | null) {
      cookieToken = next;
    },
  };
}

describe('P0 #1: exact-host URL validation and token protection', () => {
  afterEach(() => {
    setWebRequestExecutor(null);
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('rejects evil-suffix hosts, userinfo tricks, http downgrades, and non-443 ports while allowing legitimate cursors', () => {
    expect(parseAllowedApiUrl('https://api-v2.soundcloud.com.evil.com/me')).toBeNull();
    expect(parseAllowedApiUrl('https://api-v2.soundcloud.com@evil.com/me')).toBeNull();
    expect(parseAllowedApiUrl('http://api-v2.soundcloud.com/me')).toBeNull();
    expect(parseAllowedApiUrl('https://api-v2.soundcloud.com:8443/me')).toBeNull();
    expect(parseAllowedApiUrl('https://api-v2.soundcloud.com/stream?offset=123&limit=20')?.hostname).toBe(
      'api-v2.soundcloud.com',
    );

    expect(isAllowedTranscodingUrl('https://api-v2.soundcloud.com.evil.com/media/1')).toBe(false);
    expect(isAllowedTranscodingUrl('https://api-v2.soundcloud.com@evil.com/media/1')).toBe(false);
    expect(isAllowedTranscodingUrl('http://api-v2.soundcloud.com/media/1')).toBe(false);
    expect(isAllowedTranscodingUrl('https://api-v2.soundcloud.com/media/soundcloud:tracks:1/stream/hls')).toBe(true);
  });

  it('does not attach Authorization token to disallowed transcoding URLs', async () => {
    installMockBrowser('secret-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/tracks/123')) {
        return new Response(
          JSON.stringify({
            id: 123,
            title: 'Test',
            track_authorization: 'ta',
            media: {
              transcodings: [
                {
                  url: 'https://api-v2.soundcloud.com.evil.com/media/steal',
                  format: { protocol: 'hls', mime_type: 'audio/mp4' },
                  preset: 'aac_160k',
                },
                {
                  url: 'https://api-v2.soundcloud.com@evil.com/media/steal2',
                  format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
                },
                {
                  url: 'http://api-v2.soundcloud.com/media/downgrade',
                  format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });

    const result = await stream('123');
    expect(result).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('https://api-v2.soundcloud.com/tracks/123');
  });
});

describe('P0 #2: browser sign-out and account switch cookie watcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invalidateSession();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('clears stored token and broadcasts signed-out when oauth_token cookie is removed', async () => {
    const env = installMockBrowser('token-a');
    env.storageData['soundcloud.user'] = { id: '1', name: 'Alice', handle: 'alice', avatarUrl: null };
    const broadcast = vi.fn();
    const watcher = createCookieWatcher(broadcast);

    env.setCookie(null);
    watcher({ name: 'oauth_token', value: '', domain: '.soundcloud.com' } as Browser.cookies.Cookie, true);
    await vi.advanceTimersByTimeAsync(1100);

    expect(env.storageData['soundcloud.oauthToken']).toBeUndefined();
    expect(env.storageData['soundcloud.user']).toBeUndefined();
    expect(broadcast).toHaveBeenCalledWith({
      event: 'soundcloud.authState',
      data: { browserSignedIn: false, connected: false, signedIn: false, user: null, problem: null },
    });
  });

  it('invalidates cached profile and broadcasts new account when oauth_token cookie changes', async () => {
    const env = installMockBrowser('token-a');
    env.storageData['soundcloud.user'] = { id: '1', name: 'Alice', handle: 'alice', avatarUrl: null };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const auth = new Headers(init?.headers).get('Authorization');
      if (String(input).includes('/me')) {
        if (auth === 'OAuth token-b') {
          return new Response(JSON.stringify({ id: 2, username: 'Bob', permalink: 'bob' }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    // Warm session as Alice
    const first = await authState();
    expect(first.user?.id).toBe('1');

    const broadcast = vi.fn();
    const watcher = createCookieWatcher(broadcast);
    env.setCookie('token-b');
    watcher({ name: 'oauth_token', value: 'token-b', domain: '.soundcloud.com' } as Browser.cookies.Cookie, false);
    await vi.advanceTimersByTimeAsync(1100);

    expect(env.storageData['soundcloud.oauthToken']).toBe('token-b');
    expect(broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'soundcloud.authState',
        data: expect.objectContaining({ signedIn: true, user: expect.objectContaining({ id: '2', name: 'Bob' }) }),
      }),
    );
  });
});

describe('P1 #3: playlist PUT truncation guard and empty list update', () => {
  beforeEach(() => {
    invalidateSession();
    installMockBrowser('token-a');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('refuses to PUT when SoundCloud returns fewer tracks than track_count', async () => {
    const putSpy = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') {
        putSpy(url, init.body);
        return new Response('{}', { status: 200 });
      }
      if (url.includes('/me')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      if (url.includes('/playlists/77')) {
        return new Response(
          JSON.stringify({
            id: 77,
            title: 'Huge Playlist',
            track_count: 500,
            tracks: Array.from({ length: 100 }, (_, i) => ({ id: i + 1 })),
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    await expect(updatePlaylistTracks('77', { addTrackIds: ['999'] })).rejects.toThrow(/incomplete track list/i);
    expect(putSpy).not.toHaveBeenCalled();
  });

  it('allows emptying a complete playlist with trackIds: []', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/me')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      if (url.includes('/playlists/88') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            id: 88,
            title: 'Small Playlist',
            track_count: 1,
            tracks: [{ id: 10, title: 'One', user: { id: 1, username: 'Alice' } }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/playlists/88') && init?.method === 'PUT') {
        expect(JSON.parse(String(init.body))).toEqual({ playlist: { tracks: [] } });
        return new Response(
          JSON.stringify({
            id: 88,
            title: 'Small Playlist',
            sharing: 'private',
            user: { id: 1, username: 'Alice' },
            track_count: 0,
            tracks: [],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    const updated = await updatePlaylistTracks('88', { trackIds: [] });
    expect(updated.trackCount).toBe(0);
    expect(updated.tracks).toEqual([]);
  });
});

describe('P1 #5: non-idempotent POST writes do not duplicate', () => {
  beforeEach(() => {
    invalidateSession();
    installMockBrowser('token-a');
  });

  afterEach(() => {
    setWebRequestExecutor(null);
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('throws outcome-unknown without falling back to fetch when executor returns null after send', async () => {
    const fetchCalls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      fetchCalls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      if (String(input).includes('/me')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 99, title: 'Dup' }), { status: 200 });
    });

    const executor = vi.fn(async () => null);
    setWebRequestExecutor(executor);

    await expect(createPlaylist('Test', 'private', [])).rejects.toBeInstanceOf(SoundCloudOutcomeUnknownError);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(fetchCalls.filter((c) => c.startsWith('POST'))).toHaveLength(0);
  });

  it('falls back to fetch only when executor explicitly proves notSent: true', async () => {
    let postCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/me')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      if (init?.method === 'POST') {
        postCount++;
        return new Response(JSON.stringify({ id: 99, title: 'Created', sharing: 'private' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    setWebRequestExecutor(async () => ({ status: 0, body: '', notSent: true }));
    const created = await createPlaylist('Safe', 'private', []);
    expect(created.id).toBe('99');
    expect(postCount).toBe(1);
  });

  it('does not auto-retry POST on 401 after send', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/me')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    const executor = vi.fn(async () => ({ status: 401, body: '{"error":"unauthorized"}' }));
    setWebRequestExecutor(executor);

    await expect(postComment('123', 'Hello world')).rejects.toBeInstanceOf(SoundCloudAuthError);
    expect(executor).toHaveBeenCalledTimes(1);
  });
});

describe('P2 #13 & #15: error propagation and pagination consistency', () => {
  beforeEach(() => {
    invalidateSession();
    installMockBrowser('token-a');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('P2 #13: charts(), playlists(), suggestions(), and reposts() throw instead of returning empty on API error', async () => {
    const { charts, playlists, suggestions, reposts } = await import('../../extension/lib/soundcloud');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/me?')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      return new Response('server boom', { status: 500 });
    });

    await expect(charts('top', 'soundcloud:genres:all-music', 20, 0)).rejects.toThrow(/HTTP 500/);
    await expect(playlists()).rejects.toThrow(/HTTP 500/);
    await expect(suggestions('daft')).rejects.toThrow(/HTTP 500/);
    await expect(reposts(35)).rejects.toThrow(/HTTP 500/);
  });

  it('P2 #15: featured_tracks without next_href does not advertise a cross-source page 2, and raw collection count advances offset', async () => {
    const { charts } = await import('../../extension/lib/soundcloud');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/featured_tracks/top/electronic') {
        return new Response(
          JSON.stringify({
            collection: [
              { id: 1, title: 'A', user: { id: 10, username: 'Art' } },
              { id: 2, title: 'B', user: { id: 10, username: 'Art' } },
            ],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/search/tracks') {
        return new Response(
          JSON.stringify({
            collection: [
              { id: 1, title: 'Dup', user: { id: 10, username: 'Art' } },
              { id: 1, title: 'Dup', user: { id: 10, username: 'Art' } },
              { id: 2, title: 'Unique', user: { id: 10, username: 'Art' } },
            ],
            next_href: 'https://api-v2.soundcloud.com/search/tracks?offset=3',
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    const featured = await charts('top', 'soundcloud:genres:electronic', 2, 0);
    expect(featured.nextOffset).toBeNull();

    const all = await charts('top', 'soundcloud:genres:all-music', 3, 0);
    expect(all.tracks).toHaveLength(2);
    expect(all.nextOffset).toBe(3);
  });

  it('P2 #19: postComment rejects >1000 characters instead of silently truncating', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/me?')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    await expect(postComment('123', 'a'.repeat(1001))).rejects.toThrow(/1000/);
  });

  it('smoke fix: deletePlaylist treats HTTP 404 (already deleted) as { ok: true } and propagates HTTP 500', async () => {
    const { deletePlaylist } = await import('../../extension/lib/soundcloud');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/me?')) {
        return new Response(JSON.stringify({ id: 1, username: 'Alice', permalink: 'alice' }), { status: 200 });
      }
      if (init?.method === 'DELETE' && String(input).includes('/playlists/404')) {
        return new Response('{}', { status: 404 });
      }
      return new Response('boom', { status: 500 });
    });

    await expect(deletePlaylist('404')).resolves.toEqual({ ok: true });
    await expect(deletePlaylist('500')).rejects.toThrow(/HTTP 500/);
  });
});
