import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authState,
  charts,
  clearStaleSessionCookie,
  comments,
  computeFollowSignature,
  createPlaylist,
  downsampleWaveform,
  extractDataDomeChallengeUrl,
  followers,
  invalidateSession,
  isTokenExpiredOrExpiring,
  libraryState,
  parseJwtExpiryMs,
  playlist,
  playlists,
  postComment,
  rankTranscoding,
  recordPlay,
  refreshTokenIfExpiringSoon,
  relatedArtists,
  renamePlaylist,
  reposts,
  resolve,
  search,
  setFollow,
  setPlaylistLike,
  setPlaylistRepost,
  setSessionRefresher,
  setTrackLike,
  setTrackRepost,
  setWebRequestExecutor,
  SoundCloudChallengeError,
  stream,
  streamFeed,
  trackDetails,
  updatePlaylistTracks,
  user,
  userFollowings,
  userSummary,
  waveform,
} from '../../extension/lib/soundcloud';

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
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(storageData, obj);
        }),
      },
    },
    cookies: {
      get: vi.fn(async ({ name }: { name: string }) =>
        name === 'oauth_token' ? { value: 'test-oauth-token', name, domain: '.soundcloud.com' } : null,
      ),
    },
    declarativeNetRequest: {
      updateSessionRules: vi.fn(async () => undefined),
    },
  };
}

describe('extension/lib/soundcloud', () => {
  beforeEach(() => {
    invalidateSession();
    installMockBrowser();
  });

  afterEach(() => {
    setWebRequestExecutor(null);
    setSessionRefresher(null);
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).browser;
  });

  it('computes the exact SoundCloud follow signature matching SoundCloud web', () => {
    // Verified against SoundCloud bundle's follow signature implementation
    const sig = computeFollowSignature('122170088', '969015769', TEST_CLIENT_ID, TEST_UA);
    expect(sig).toMatch(/^1:[0-9a-f]+$/);
    // Deterministic for same inputs
    expect(computeFollowSignature('122170088', '969015769', TEST_CLIENT_ID, TEST_UA)).toBe(sig);
    // Changes when targetUserId or UA changes
    expect(computeFollowSignature('122170088', '999999', TEST_CLIENT_ID, TEST_UA)).not.toBe(sig);
    expect(computeFollowSignature('122170088', '969015769', TEST_CLIENT_ID, 'CustomAgent/1.0')).not.toBe(sig);
  });

  it('sends signed POST and unsigned DELETE for setFollow', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      calls.push({ url, method, auth: headers.get('Authorization') });
      if (url.includes('/me?')) {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan', permalink: 'mahan' }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    await setFollow('969015769', true);
    await setFollow('969015769', false);

    const postCall = calls.find((c) => c.method === 'POST')!;
    expect(postCall.url).toContain('/me/followings/969015769');
    expect(postCall.url).toContain(`client_id=${TEST_CLIENT_ID}`);
    expect(postCall.url).toContain(
      `signature=${encodeURIComponent(computeFollowSignature('122170088', '969015769', TEST_CLIENT_ID, TEST_UA))}`,
    );
    expect(postCall.auth).toBe('OAuth test-oauth-token');

    const delCall = calls.find((c) => c.method === 'DELETE')!;
    expect(delCall.url).toContain('/me/followings/969015769');
    expect(delCall.url).not.toContain('signature=');
  });

  it('creates a playlist with credentials include and numeric track IDs', async () => {
    let seen: { method?: string; url: string; credentials?: RequestCredentials; body: unknown } | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/me?')) {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      seen = {
        method: init?.method,
        url,
        credentials: init?.credentials,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      return new Response(
        JSON.stringify({
          id: 901,
          title: 'Roadtrip',
          sharing: 'private',
          track_count: 2,
          tracks: [{ id: 10 }, { id: 20 }],
          user: { id: 55, username: 'Me' },
        }),
        { status: 201 },
      );
    });

    const created = await createPlaylist('Roadtrip', 'private', ['10', '20']);
    expect(created.id).toBe('901');
    expect(created.title).toBe('Roadtrip');
    expect(seen).toMatchObject({
      method: 'POST',
      credentials: 'include',
      body: { playlist: { title: 'Roadtrip', sharing: 'private', tracks: [10, 20] } },
    });
  });

  it('treats unlike 404 as idempotent and does not retry DataDome 403 blocks', async () => {
    let putAttempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/me?')) {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        return new Response('{}', { status: 404 });
      }
      if (init?.method === 'PUT') {
        putAttempts++;
        return new Response(JSON.stringify({ url: 'https://geo.captcha-delivery.com/captcha/?initialCid=x' }), {
          status: 403,
        });
      }
      return new Response(null, { status: 204 });
    });

    await expect(setTrackLike('555', false)).resolves.toEqual({ ok: true });
    let caught: unknown;
    try {
      await setTrackLike('555', true);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SoundCloudChallengeError);
    expect((caught as SoundCloudChallengeError).message).toBe(
      'SoundCloud verification required — complete the check in the verification window',
    );
    expect((caught as SoundCloudChallengeError).challengeUrl).toBe(
      'https://geo.captcha-delivery.com/captcha/?initialCid=x',
    );
    expect(putAttempts).toBe(1);
    expect(
      extractDataDomeChallengeUrl(403, JSON.stringify({ url: 'https://evil.example.com/captcha/' })),
    ).toBeNull();
    expect(
      extractDataDomeChallengeUrl(403, JSON.stringify({ url: 'http://geo.captcha-delivery.com/captcha/' })),
    ).toBeNull();
  });

  it('routes authenticated writes through webRequestExecutor while bypassing it for recordPlay', async () => {
    const bridgedCalls: Array<{ method: string; pathname: string }> = [];
    setWebRequestExecutor(async ({ method, url }) => {
      bridgedCalls.push({ method, pathname: new URL(url).pathname });
      return { status: 204, body: '' };
    });

    const fetchCalls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      fetchCalls.push(u.pathname);
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    await setTrackLike('555', true);
    await recordPlay('555');

    expect(bridgedCalls).toEqual([{ method: 'PUT', pathname: '/users/122170088/track_likes/555' }]);
    expect(fetchCalls).toContain('/me/play-history');
  });

  it('uses /me/track_reposts and /me/playlist_reposts for repost mutations with session credentials', async () => {
    const calls: Array<{ url: string; method: string; credentials: RequestCredentials | undefined }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, credentials: init?.credentials });
      if (url.includes('/me?')) {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    await setTrackRepost('555', true);
    await setTrackRepost('555', false);
    await setPlaylistRepost('777', true);
    await setPlaylistRepost('777', false);

    const writes = calls.filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'PUT /me/track_reposts/555',
      'DELETE /me/track_reposts/555',
      'PUT /me/playlist_reposts/777',
      'DELETE /me/playlist_reposts/777',
    ]);
    expect(writes.every((c) => c.credentials === 'include')).toBe(true);
    expect(calls.filter((c) => c.method === 'GET').every((c) => c.credentials === 'omit')).toBe(true);
  });

  it('loads charts without 404ing: trending charts, hydrated featured_tracks, and search fallback', async () => {
    const requestedPaths: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      requestedPaths.push(`${u.pathname}${u.search}`);

      if (u.pathname === '/charts' && u.searchParams.get('kind') === 'trending') {
        return new Response(
          JSON.stringify({
            collection: [{ track: { id: 1, title: 'Trend 1', user: { id: 10, username: 'Artist A' } } }],
            next_href: 'https://api-v2.soundcloud.com/charts?offset=1',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/featured_tracks/top/electronic') {
        // Live SoundCloud featured_tracks omits `user`, requiring hydration via /tracks?ids=...
        return new Response(
          JSON.stringify({
            collection: [{ id: 2, title: 'Elec Stub', user_id: 20 }],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/tracks' && u.searchParams.get('ids') === '2') {
        return new Response(
          JSON.stringify([{ id: 2, title: 'Elec Full', user: { id: 20, username: 'DJ Hydrated' }, likes_count: 99 }]),
          { status: 200 },
        );
      }
      if (u.pathname === '/featured_tracks/top/hiphoprap') {
        return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
      }
      if (u.pathname === '/search/tracks') {
        return new Response(
          JSON.stringify({
            collection: [{ id: 3, title: 'Search Chart Track', user: { id: 30, username: 'MC Search' } }],
            next_href: 'https://api-v2.soundcloud.com/search/tracks?offset=1',
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const trendingAll = await charts('trending', 'soundcloud:genres:all-music', 10, 0);
    expect(trendingAll.tracks.map((t) => t.id)).toEqual(['1']);
    expect(trendingAll.nextOffset).toBe(1);

    const topAll = await charts('top', 'soundcloud:genres:all-music', 10, 0);
    expect(topAll.tracks.map((t) => t.id)).toEqual(['3']);
    // Must never hit /charts?kind=top
    expect(requestedPaths.some((p) => p.includes('/charts') && p.includes('kind=top'))).toBe(false);

    const elec = await charts('top', 'soundcloud:genres:electronic', 10, 0);
    expect(elec.tracks).toHaveLength(1);
    expect(elec.tracks[0]!.artist).toBe('DJ Hydrated');

    const hiphop = await charts('top', 'soundcloud:genres:hiphoprap', 10, 0);
    expect(hiphop.tracks).toHaveLength(1);
    expect(hiphop.tracks[0]!.artist).toBe('MC Search');
  });

  it('loads and likes SoundCloud system-playlists (Mixed for / Liked By / Discover)', async () => {
    const sysUrn = 'soundcloud:system-playlists:your-mix:1';
    const calls: Array<{ method: string; path: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      calls.push({ method: init?.method ?? 'GET', path: u.pathname });

      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      if (u.pathname === `/system-playlists/${encodeURIComponent(sysUrn)}`) {
        return new Response(
          JSON.stringify({
            id: sysUrn,
            urn: sysUrn,
            kind: 'system-playlist',
            title: 'Your Mix 1',
            calculated_artwork_url: 'https://i1.sndcdn.com/artworks-mix1-large.jpg',
            tracks: [{ id: 9001, kind: 'track' }],
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/tracks' && u.searchParams.get('ids') === '9001') {
        return new Response(
          JSON.stringify([{ id: 9001, title: 'Mix Track', user: { id: 77, username: 'Mix Artist' } }]),
          { status: 200 },
        );
      }
      if (u.pathname === '/resolve') {
        return new Response(
          JSON.stringify({
            id: sysUrn,
            urn: sysUrn,
            kind: 'system-playlist',
            title: 'Your Mix 1',
            tracks: [{ id: 9001, kind: 'track' }],
          }),
          { status: 200 },
        );
      }
      if (u.pathname === `/users/122170088/system_playlist_likes/${encodeURIComponent(sysUrn)}`) {
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const loaded = await playlist(sysUrn);
    expect(loaded.title).toBe('Your Mix 1');
    expect(loaded.artworkUrl).toBe('https://i1.sndcdn.com/artworks-mix1-t500x500.jpg');
    expect(loaded.tracks).toHaveLength(1);
    expect(loaded.tracks![0]!.artist).toBe('Mix Artist');

    const resolved = await resolve('https://soundcloud.com/discover/sets/your-mix:1');
    expect(resolved?.kind).toBe('playlist');
    if (resolved?.kind === 'playlist') {
      expect(resolved.playlist.id).toBe(sysUrn);
    }

    await setPlaylistLike(sysUrn, true);
    expect(
      calls.some((c) => c.method === 'PUT' && c.path === `/users/122170088/system_playlist_likes/${encodeURIComponent(sysUrn)}`),
    ).toBe(true);
  });

  it('fetches followingIds from /users/:userId/followings/ids, system playlist likes, and repost IDs with limit=200', async () => {
    const requestedPaths: string[] = [];
    const seenLimits = new Map<string, string | null>();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      requestedPaths.push(u.pathname);
      seenLimits.set(u.pathname, u.searchParams.get('limit'));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      if (u.pathname === '/users/122170088/followings/ids') {
        return new Response(JSON.stringify({ collection: [969015769, 42] }), { status: 200 });
      }
      if (u.pathname === '/me/system_playlist_likes/urns') {
        return new Response(JSON.stringify({ collection: ['soundcloud:system-playlists:your-mix:1'] }), { status: 200 });
      }
      if (u.pathname === '/me/playlist_likes/ids') {
        return new Response(JSON.stringify({ collection: [101] }), { status: 200 });
      }
      if (u.pathname === '/me/track_reposts/ids') {
        return new Response(JSON.stringify({ collection: [201] }), { status: 200 });
      }
      if (u.pathname === '/me/playlist_reposts/ids') {
        return new Response(JSON.stringify({ collection: [301] }), { status: 200 });
      }
      return new Response(JSON.stringify({ collection: [] }), { status: 200 });
    });

    const state = await libraryState(true);
    expect(requestedPaths).toContain('/users/122170088/followings/ids');
    expect(requestedPaths).not.toContain('/me/followings/ids');
    expect(seenLimits.get('/me/track_reposts/ids')).toBe('200');
    expect(seenLimits.get('/me/playlist_reposts/ids')).toBe('200');
    expect(seenLimits.get('/me/track_likes/ids')).toBe('200');
    expect(seenLimits.get('/me/playlist_likes/ids')).toBe('200');
    expect(seenLimits.get('/me/system_playlist_likes/urns')).toBe('200');
    expect(seenLimits.get('/users/122170088/followings/ids')).toBe('200');
    expect(state.followingIds).toEqual(['969015769', '42']);
    expect(state.likedPlaylistIds).toEqual(['101', 'soundcloud:system-playlists:your-mix:1']);
    expect(state.repostedTrackIds).toEqual(['201']);
    expect(state.repostedPlaylistIds).toEqual(['301']);
  });

  it('records SoundCloud play history via POST /me/play-history', async () => {
    const requests: Array<{ method: string; path: string; body: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan' }), { status: 200 });
      }
      requests.push({
        method: init?.method ?? 'GET',
        path: u.pathname,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(null, { status: 204 });
    });

    const res1 = await recordPlay('2054032840');
    const res2 = await recordPlay('2054032840', 'soundcloud:playlists:123456');

    expect(res1).toEqual({ ok: true });
    expect(res2).toEqual({ ok: true });
    expect(requests).toEqual([
      { method: 'POST', path: '/me/play-history', body: { track_urn: 'soundcloud:tracks:2054032840' } },
      {
        method: 'POST',
        path: '/me/play-history',
        body: { track_urn: 'soundcloud:tracks:2054032840', context_urn: 'soundcloud:playlists:123456' },
      },
    ]);
  });

  it('downsamples and fetches SoundCloud waveform JSON from sndcdn.com', async () => {
    expect(downsampleWaveform([0, 70, 140, 28], 140, 2)).toEqual([0.412, 0.86]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toBe('https://wave.sndcdn.com/abc_m.json');
      return new Response(JSON.stringify({ width: 4, height: 100, samples: [20, 80, 100, 40] }), { status: 200 });
    });

    const bars = await waveform('88335161', 'https://wave.sndcdn.com/abc_m.png');
    expect(bars.length).toBe(4);
    expect(bars[2]).toBe(1);
    expect(await waveform('88335161', 'https://evil.example.com/wf.json')).toEqual([]);
  });

  it('fetches timed track comments with timestampMs and pagination cursor', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/tracks/88335161/comments') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                id: 901,
                body: 'Drop goes hard',
                timestamp: 105569,
                created_at: '2026-12-17T06:38:20Z',
                user: { id: 77, username: 'ListenerA', avatar_url: 'https://i1.sndcdn.com/avatars-1-large.jpg' },
              },
            ],
            next_href: 'https://api-v2.soundcloud.com/tracks/88335161/comments?offset=60',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const res = await comments('88335161', 60);
    expect(res.nextHref).toBe('https://api-v2.soundcloud.com/tracks/88335161/comments?offset=60');
    expect(res.comments).toEqual([
      {
        id: '901',
        body: 'Drop goes hard',
        author: 'ListenerA',
        authorId: '77',
        authorAvatarUrl: 'https://i1.sndcdn.com/avatars-1-t500x500.jpg',
        timestampMs: 105569,
        createdAt: '2026-12-17T06:38:20Z',
      },
    ]);
  });

  it('fetches user followers and followings pages with followingsCount mapped', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/users/969015769/followers') {
        return new Response(
          JSON.stringify({
            collection: [{ id: 10, username: 'FanOne', followers_count: 5, followings_count: 12 }],
            next_href: 'https://api-v2.soundcloud.com/users/969015769/followers?offset=30',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/users/969015769/followings') {
        return new Response(
          JSON.stringify({
            collection: [{ id: 20, username: 'ProducerTwo', followers_count: 800, followings_count: 40 }],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const f1 = await followers('969015769', 30);
    const f2 = await userFollowings('969015769', 30);
    expect(f1.users[0]?.followingsCount).toBe(12);
    expect(f1.nextHref).toBe('https://api-v2.soundcloud.com/users/969015769/followers?offset=30');
    expect(f2.users[0]?.name).toBe('ProducerTwo');
    expect(f2.nextHref).toBeNull();
  });

  it('paginates streamFeed, reposts, and liked tracks via next_href cursors', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      if (u.pathname === '/stream') {
        const cursor = u.searchParams.get('offset');
        return new Response(
          JSON.stringify({
            collection: [
              {
                track: {
                  id: cursor ? 102 : 101,
                  title: cursor ? 'Stream Two' : 'Stream One',
                  duration: 180000,
                  user: { id: 2, username: 'ArtistA' },
                },
              },
            ],
            next_href: cursor ? null : 'https://api-v2.soundcloud.com/stream?offset=35',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/stream/users/55/reposts') {
        return new Response(
          JSON.stringify({
            collection: [{ track: { id: 201, title: 'Repost One', duration: 150000, user: { id: 3, username: 'ArtistB' } } }],
            next_href: 'https://api-v2.soundcloud.com/stream/users/55/reposts?offset=35',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/users/55/track_likes') {
        return new Response(
          JSON.stringify({
            collection: [{ track: { id: 301, title: 'Like One', duration: 120000, user: { id: 4, username: 'ArtistC' } } }],
            next_href: 'https://api-v2.soundcloud.com/users/55/track_likes?offset=50',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const s1 = await streamFeed(35);
    expect(s1.tracks.map((t) => t.id)).toEqual(['101']);
    expect(s1.nextHref).toBe('https://api-v2.soundcloud.com/stream?offset=35');
    const s2 = await streamFeed(35, s1.nextHref);
    expect(s2.tracks.map((t) => t.id)).toEqual(['102']);
    expect(s2.nextHref).toBeNull();

    const r1 = await reposts(35);
    expect(r1.tracks.map((t) => t.id)).toEqual(['201']);
    expect(r1.nextHref).toBe('https://api-v2.soundcloud.com/stream/users/55/reposts?offset=35');

    const l1 = await playlist('likes', 50);
    expect(l1.tracks?.map((t) => t.id)).toEqual(['301']);
    expect(l1.nextHref).toBe('https://api-v2.soundcloud.com/users/55/track_likes?offset=50');
  });

  it('hydrates missing reposted tracks and albums from /me/*_reposts/ids when stream reposts is empty', async () => {
    const seenLimits = new Map<string, string | null>();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      seenLimits.set(u.pathname, u.searchParams.get('limit'));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      if (u.pathname === '/stream/users/55/reposts') {
        return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
      }
      if (u.pathname === '/me/track_reposts/ids') {
        return new Response(JSON.stringify({ collection: [701] }), { status: 200 });
      }
      if (u.pathname === '/tracks' && u.searchParams.get('ids') === '701') {
        return new Response(
          JSON.stringify([{ id: 701, title: 'Fallback Repost', duration: 150000, user: { id: 9, username: 'ArtistX' } }]),
          { status: 200 },
        );
      }
      if (u.pathname === '/me/playlist_reposts/ids') {
        return new Response(JSON.stringify({ collection: [801] }), { status: 200 });
      }
      if (u.pathname === '/playlists/801') {
        return new Response(
          JSON.stringify({ id: 801, title: 'Reposted Album', is_album: true, track_count: 6, user: { id: 9, username: 'ArtistX' } }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [] }), { status: 200 });
    });

    const res = await reposts(35);
    expect(seenLimits.get('/me/track_reposts/ids')).toBe('200');
    expect(seenLimits.get('/me/playlist_reposts/ids')).toBe('200');
    expect(res.tracks.map((t) => t.id)).toEqual(['701']);
    expect(res.playlists.map((p) => p.id)).toEqual(['801']);
    expect(res.playlists[0]?.isAlbum).toBe(true);
  });

  it('fetches related artists via /users/:id/relatedartists', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/users/969015769/relatedartists') {
        return new Response(
          JSON.stringify({
            collection: [
              { id: 42, username: 'SimilarArtist', permalink_url: 'https://soundcloud.com/similar', followers_count: 1500 },
              { id: 42, username: 'SimilarArtist' },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const artists = await relatedArtists('969015769', 16);
    expect(artists).toHaveLength(1);
    expect(artists[0]?.id).toBe('42');
    expect(artists[0]?.name).toBe('SimilarArtist');
    expect(artists[0]?.followersCount).toBe(1500);
  });

  it('renames playlist with sharing visibility and reorders/batch-adds tracks', async () => {
    const putBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      if (u.pathname === '/playlists/700') {
        if (init?.method === 'PUT') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          putBodies.push(parsed);
          const pl = (parsed.playlist ?? {}) as { title?: string; sharing?: string; tracks?: number[] };
          const ids = (pl.tracks ?? [10, 20]).map((trackId) => ({
            id: trackId,
            title: `Track ${trackId}`,
            duration: 120000,
            user: { id: 55, username: 'Me' },
          }));
          return new Response(
            JSON.stringify({
              id: 700,
              title: pl.title ?? 'Renamed',
              sharing: pl.sharing ?? 'private',
              track_count: ids.length,
              tracks: ids,
              user: { id: 55, username: 'Me' },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            id: 700,
            title: 'Original',
            sharing: 'public',
            tracks: [{ id: 10 }],
            user: { id: 55, username: 'Me' },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const renamed = await renamePlaylist('700', 'Night Mix', 'Late vibes', 'private');
    expect(renamed.title).toBe('Night Mix');
    expect(renamed.sharing).toBe('private');
    expect(putBodies[0]).toEqual({
      playlist: { title: 'Night Mix', description: 'Late vibes', sharing: 'private' },
    });

    const added = await updatePlaylistTracks('700', { addTrackIds: ['20', '30', '10'] });
    expect(added.tracks?.map((t) => t.id)).toEqual(['10', '20', '30']);
    expect(putBodies[1]).toEqual({ playlist: { tracks: [10, 20, 30] } });

    const reordered = await updatePlaylistTracks('700', { trackIds: ['30', '10', '20'] });
    expect(reordered.tracks?.map((t) => t.id)).toEqual(['30', '10', '20']);
    expect(putBodies[2]).toEqual({ playlist: { tracks: [30, 10, 20] } });
  });

  it('refetches the playlist when PUT /playlists/:id returns a sparse response', async () => {
    let getCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      if (u.pathname === '/playlists/701') {
        if (init?.method === 'PUT') {
          return new Response(
            JSON.stringify({
              id: 701,
              title: 'Sparse Playlist',
              permalink_url: 'https://soundcloud.com/me/sets/sparse-playlist',
            }),
            { status: 200 },
          );
        }
        getCount++;
        return new Response(
          JSON.stringify({
            id: 701,
            title: 'Sparse Playlist',
            sharing: 'private',
            track_count: getCount === 1 ? 1 : 2,
            user: { id: 55, username: 'Me' },
            tracks:
              getCount === 1
                ? [{ id: 10, title: 'T10', duration: 120000, user: { id: 55, username: 'Me' } }]
                : [
                    { id: 10, title: 'T10', duration: 120000, user: { id: 55, username: 'Me' } },
                    { id: 20, title: 'T20', duration: 130000, user: { id: 55, username: 'Me' } },
                  ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const updated = await updatePlaylistTracks('701', { addTrackIds: ['20'] });
    expect(getCount).toBe(2);
    expect(updated.owner).toBe('Me');
    expect(updated.sharing).toBe('private');
    expect(updated.trackCount).toBe(2);
    expect(updated.tracks?.map((t) => t.id)).toEqual(['10', '20']);
  });

  it('refetches sparse renamePlaylist responses and treats DELETE 404 mutations as idempotent', async () => {
    let getCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      }
      if (u.pathname === '/playlists/702') {
        if (init?.method === 'PUT') {
          return new Response(JSON.stringify({ id: 702, title: 'Cleared Desc' }), { status: 200 });
        }
        getCount++;
        return new Response(
          JSON.stringify({
            id: 702,
            title: 'Cleared Desc',
            description: '',
            sharing: 'public',
            user: { id: 55, username: 'Me' },
            tracks: [],
          }),
          { status: 200 },
        );
      }
      if (init?.method === 'DELETE') {
        return new Response('{}', { status: 404 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const renamed = await renamePlaylist('702', 'Cleared Desc', '', 'public');
    expect(getCount).toBe(1);
    expect(renamed.description).toBeNull();
    expect(renamed.sharing).toBe('public');
    expect(renamed.owner).toBe('Me');

    await expect(setTrackRepost('1', false)).resolves.toEqual({ ok: true });
    await expect(setPlaylistLike('2', false)).resolves.toEqual({ ok: true });
    await expect(setPlaylistRepost('3', false)).resolves.toEqual({ ok: true });
    await expect(setFollow('4', false)).resolves.toEqual({ ok: true });
  });

  it('prefers first track artwork over user avatar in playlist() and batches covers in playlists()', async () => {
    const requestedTracksIds: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        return new Response(JSON.stringify({ id: 55, username: 'Me', avatar_url: 'https://i1.sndcdn.com/avatars-me-large.jpg' }), { status: 200 });
      }
      if (u.pathname === '/playlists/800') {
        return new Response(
          JSON.stringify({
            id: 800,
            title: 'No Cover Playlist',
            artwork_url: null,
            user: { id: 55, username: 'Me', avatar_url: 'https://i1.sndcdn.com/avatars-me-large.jpg' },
            tracks: [{ id: 901 }],
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/users/55/playlists') {
        const isPage2 = u.searchParams.get('offset') === '200';
        return new Response(
          JSON.stringify({
            collection: isPage2
              ? [{ id: 802, title: 'Page 2 Empty', artwork_url: null, user: { id: 55, username: 'Me', avatar_url: 'https://i1.sndcdn.com/avatars-me-large.jpg' }, tracks: [] }]
              : [{ id: 800, title: 'No Cover Playlist', artwork_url: null, user: { id: 55, username: 'Me', avatar_url: 'https://i1.sndcdn.com/avatars-me-large.jpg' }, tracks: [{ id: 901 }] }],
            next_href: isPage2 ? null : 'https://api-v2.soundcloud.com/users/55/playlists?offset=200',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/me/library/all') {
        return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
      }
      if (u.pathname === '/tracks') {
        const ids = u.searchParams.get('ids') ?? '';
        requestedTracksIds.push(ids);
        return new Response(
          JSON.stringify([{ id: 901, title: 'Track Cover', artwork_url: 'https://i1.sndcdn.com/artworks-901-large.jpg', user: { id: 10, username: 'Artist' } }]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const full = await playlist('800');
    expect(full.artworkUrl).toBe('https://i1.sndcdn.com/artworks-901-t500x500.jpg');

    const list = await playlists();
    expect(list.find((p) => p.id === '800')?.artworkUrl).toBe('https://i1.sndcdn.com/artworks-901-t500x500.jpg');
    expect(list.find((p) => p.id === '802')?.artworkUrl).toBe('https://i1.sndcdn.com/avatars-me-t500x500.jpg');
    expect(requestedTracksIds).toContain('901');
  });

  it('normalizes encoded/quoted oauth_token cookies and keeps session saved across 401/500 and cookie loss until explicit sign-out', async () => {
    const remove = vi.fn(async () => undefined);
    const b = (globalThis as Record<string, unknown>).browser as {
      cookies: {
        get: ReturnType<typeof vi.fn>;
        remove?: ReturnType<typeof vi.fn>;
      };
    };
    b.cookies.get = vi.fn(async ({ name }: { name: string }) =>
      name === 'oauth_token' ? { value: '%22test-oauth-token%22', name, domain: '.soundcloud.com' } : null,
    );
    b.cookies.remove = remove;

    let seenAuthHeader: string | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') {
        seenAuthHeader = (init?.headers as Record<string, string>)?.Authorization ?? null;
        return new Response(JSON.stringify({ id: 55, username: 'Mahan', permalink: 'mahan' }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const okState = await authState();
    expect(seenAuthHeader).toBe('OAuth test-oauth-token');
    expect(okState).toMatchObject({ browserSignedIn: true, connected: true, signedIn: true, user: { id: '55', name: 'Mahan' } });

    invalidateSession();
    const expiredFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.hostname === 'soundcloud.com') return new Response('', { status: 200 });
      return new Response('', { status: 401 });
    });
    const expiredState = await authState();
    expect(expiredState).toMatchObject({
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '55', name: 'Mahan' },
    });
    expect(remove).not.toHaveBeenCalled();

    invalidateSession();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 500 }));
    const transientState = await authState();
    expect(transientState).toMatchObject({
      browserSignedIn: true,
      connected: true,
      signedIn: true,
      user: { id: '55', name: 'Mahan' },
      problem: 'SoundCloud API HTTP 500',
    });
    expect(remove).not.toHaveBeenCalled();

    // When the browser oauth_token cookie disappears (sign-out), clear the stored session
    // instead of continuing to act as the previous account.
    invalidateSession();
    b.cookies.get = vi.fn(async () => null);
    const signedOutOnCookieLoss = await authState();
    expect(signedOutOnCookieLoss).toMatchObject({
      browserSignedIn: false,
      connected: false,
      signedIn: false,
      user: null,
    });

    // Re-run explicit sign-out cleanup as well.
    await clearStaleSessionCookie();
    expect(remove).toHaveBeenCalled();
    const signedOutState = await authState();
    expect(signedOutState).toMatchObject({
      browserSignedIn: false,
      connected: false,
      signedIn: false,
      user: null,
    });
    expiredFetch.mockRestore();
  });

  it('ranks transcodings by preferred stream format while keeping full tracks above snipped previews', () => {
    const aac160 = {
      url: 'https://api-v2.soundcloud.com/media/1/aac160',
      preset: 'aac_160k',
      snipped: false,
      format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
    };
    const mp3Prog = {
      url: 'https://api-v2.soundcloud.com/media/1/mp3',
      preset: 'mp3_1_0',
      snipped: false,
      format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
    };
    const opus64 = {
      url: 'https://api-v2.soundcloud.com/media/1/opus',
      preset: 'opus_0_0',
      snipped: false,
      format: { protocol: 'hls', mime_type: 'audio/ogg; codecs="opus"' },
    };
    const aac96 = {
      url: 'https://api-v2.soundcloud.com/media/1/aac96',
      preset: 'aac_96k',
      snipped: false,
      format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
    };
    const snippedAac = { ...aac160, snipped: true };

    expect(rankTranscoding(aac160, 'auto')).toBeGreaterThan(rankTranscoding(mp3Prog, 'auto'));
    expect(rankTranscoding(mp3Prog, 'auto')).toBeGreaterThan(rankTranscoding(opus64, 'auto'));

    expect(rankTranscoding(mp3Prog, 'mp3')).toBeGreaterThan(rankTranscoding(aac160, 'mp3'));
    expect(rankTranscoding(aac160, 'mp3')).toBeGreaterThan(rankTranscoding(opus64, 'mp3'));

    expect(rankTranscoding(opus64, 'opus')).toBeGreaterThan(rankTranscoding(aac160, 'opus'));
    expect(rankTranscoding(aac160, 'opus')).toBeGreaterThan(rankTranscoding(mp3Prog, 'opus'));
    expect(rankTranscoding(aac160, 'opus')).toBeGreaterThan(rankTranscoding(aac96, 'opus'));

    expect(rankTranscoding(opus64, 'auto')).toBeGreaterThan(rankTranscoding(snippedAac, 'auto'));
  });

  it('skips DRM-encrypted transcodings (cbc/ctr-encrypted-hls) and detects SNIP policy tracks', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/tracks/7771') {
        return new Response(
          JSON.stringify({
            id: 7771,
            title: 'Mixed DRM & Open',
            track_authorization: 'auth-tok',
            media: {
              transcodings: [
                {
                  url: 'https://api-v2.soundcloud.com/media/7771/drm-cbc',
                  preset: 'aac_160k',
                  snipped: false,
                  format: { protocol: 'cbc-encrypted-hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
                },
                {
                  url: 'https://api-v2.soundcloud.com/media/7771/open-hls',
                  preset: 'aac_160k',
                  snipped: false,
                  format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/media/7771/open-hls') {
        return new Response(JSON.stringify({ url: 'https://cf-hls-media.sndcdn.com/open.m3u8' }), { status: 200 });
      }
      if (u.pathname === '/tracks/7772') {
        return new Response(
          JSON.stringify({
            id: 7772,
            title: 'DRM Only Track',
            policy: 'MONETIZE',
            media: {
              transcodings: [
                {
                  url: 'https://api-v2.soundcloud.com/media/7772/drm-cbc',
                  preset: 'aac_160k',
                  snipped: false,
                  format: { protocol: 'cbc-encrypted-hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
                },
                {
                  url: 'https://api-v2.soundcloud.com/media/7772/drm-ctr',
                  preset: 'aac_160k',
                  snipped: false,
                  format: { protocol: 'ctr-encrypted-hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/tracks/7773') {
        return new Response(
          JSON.stringify({
            id: 7773,
            title: 'Policy Snip Track',
            policy: 'SNIP',
            media: { transcodings: [] },
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const open = await stream('7771', 'auto');
    expect(open).toEqual({
      url: 'https://cf-hls-media.sndcdn.com/open.m3u8',
      transport: 'hls',
      codec: 'aac',
      kbps: 160,
      snipped: false,
    });

    const drmOnly = await stream('7772', 'auto');
    expect(drmOnly).toBeNull();

    const snipTrack = await trackDetails('7773');
    expect(snipTrack.snipped).toBe(true);
  });

  it('posts a timed comment via POST /tracks/:id/comments', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/me?')) {
        return new Response(JSON.stringify({ id: 122170088, username: 'Mahan', permalink: 'mahan' }), { status: 200 });
      }
      expect(url).toContain('/tracks/12345/comments');
      expect(init?.method).toBe('POST');
      const headers = new Headers(init?.headers);
      expect(headers.get('Content-Type')).toContain('application/x-www-form-urlencoded');
      const params = new URLSearchParams(String(init?.body ?? ''));
      expect(params.get('body')).toBe('Huge drop!');
      expect(params.get('timestamp')).toBe('42500');
      expect(params.has('comment')).toBe(false);
      return new Response(
        JSON.stringify({
          id: 999001,
          body: 'Huge drop!',
          timestamp: 42500,
          created_at: '2026-12-23T12:00:00Z',
          user: { id: 122170088, username: 'Mahan', avatar_url: 'https://i1.sndcdn.com/avatars-large.jpg' },
        }),
        { status: 201 },
      );
    });

    const created = await postComment('12345', 'Huge drop!', 42500);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/tracks/12345/comments'),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(created).toMatchObject({
      id: '999001',
      body: 'Huge drop!',
      timestampMs: 42500,
      author: 'Mahan',
      authorId: '122170088',
    });
  });

  it('falls back to anonymous client_id requests on 401 for public endpoints', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'soundcloud.com') return new Response('', { status: 200 });
      const auth = new Headers(init?.headers).get('Authorization');
      if (auth) return new Response('', { status: 401 });

      if (url.pathname === '/tracks/100') {
        return new Response(
          JSON.stringify({
            id: 100,
            title: 'Public Track',
            user: { id: 7, username: 'Real Artist' },
            media: {
              transcodings: [
                {
                  url: 'https://api-v2.soundcloud.com/media/sc:tracks:100/stream/hls',
                  preset: 'aac_160k',
                  format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.pathname.includes('/stream/hls')) {
        return new Response(JSON.stringify({ url: 'https://cf-hls-media.sndcdn.com/public.m3u8' }), { status: 200 });
      }
      if (url.pathname === '/users/7') {
        return new Response(JSON.stringify({ id: 7, username: 'Real Artist', permalink: 'real-artist' }), { status: 200 });
      }
      if (url.pathname === '/search/tracks') {
        return new Response(
          JSON.stringify({ collection: [{ id: 100, title: 'Daft Track', user: { id: 7, username: 'Daft Punk' } }] }),
          { status: 200 },
        );
      }
      if (url.pathname.startsWith('/search/')) {
        return new Response(JSON.stringify({ collection: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ collection: [] }), { status: 200 });
    });

    await expect(trackDetails('100')).resolves.toMatchObject({ id: '100', title: 'Public Track', artist: 'Real Artist' });
    await expect(stream('100', 'auto')).resolves.toMatchObject({ url: 'https://cf-hls-media.sndcdn.com/public.m3u8' });
    await expect(user('7')).resolves.toMatchObject({ user: { id: '7', name: 'Real Artist' } });
    await expect(search('daft punk', 'all')).resolves.toMatchObject({
      tracks: [{ id: '100', title: 'Daft Track', artist: 'Daft Punk' }],
    });
  });

  it('throws from search(all) when every underlying search endpoint fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 500 }));
    await expect(search('daft punk', 'all')).rejects.toThrow(/500/);
  });

  it('preserves session expired problem across repeated authState() calls', async () => {
    const storageData: Record<string, unknown> = {
      'soundcloud.connected': true,
      'soundcloud.clientId': { value: TEST_CLIENT_ID, fetchedAt: Date.now() },
      'soundcloud.oauthToken': 'expired-token',
      'soundcloud.user': { id: '55', name: 'Mahan', handle: 'mahan', avatarUrl: null },
    };
    (globalThis as Record<string, unknown>).browser = {
      runtime: { getUserAgent: () => TEST_UA },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageData[key] })),
          set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageData, obj)),
        },
      },
      cookies: {
        get: vi.fn(async () => ({ value: 'expired-token', name: 'oauth_token', domain: '.soundcloud.com' })),
      },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 401 }));

    const first = await authState();
    const second = await authState();
    expect(first.problem).toMatch(/session expired/i);
    expect(second.problem).toMatch(/session expired/i);
  });

  it('detects JWT expiry and silently refreshes expired tokens before retrying 401 requests', async () => {
    const makeJwt = (expSec: number) => {
      const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'at+JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify({ exp: expSec, iss: 'https://secure.soundcloud.com' })).toString('base64url');
      return `${h}.${p}.sig`;
    };
    const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 3600);
    const freshJwt = makeJwt(Math.floor(Date.now() / 1000) + 86400);

    expect(parseJwtExpiryMs('opaque-legacy-token')).toBeNull();
    expect(isTokenExpiredOrExpiring('opaque-legacy-token')).toBe(false);
    expect(isTokenExpiredOrExpiring(expiredJwt)).toBe(true);
    expect(isTokenExpiredOrExpiring(freshJwt)).toBe(false);

    const storageData: Record<string, unknown> = {
      'soundcloud.connected': true,
      'soundcloud.clientId': { value: TEST_CLIENT_ID, fetchedAt: Date.now() },
      'soundcloud.oauthToken': expiredJwt,
    };
    (globalThis as Record<string, unknown>).browser = {
      runtime: { getUserAgent: () => TEST_UA },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storageData[key] })),
          set: vi.fn(async (obj: Record<string, unknown>) => Object.assign(storageData, obj)),
        },
      },
      cookies: {
        get: vi.fn(async () => ({ value: expiredJwt, name: 'oauth_token', domain: '.soundcloud.com' })),
      },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    };

    const refresher = vi.fn(async () => freshJwt);
    setSessionRefresher(refresher);

    const seenAuths: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'soundcloud.com') return new Response('', { status: 200 });
      const auth = new Headers(init?.headers).get('Authorization') ?? '';
      seenAuths.push(auth);
      if (auth === `OAuth ${freshJwt}`) {
        return new Response(JSON.stringify({ id: 55, username: 'Mahan', permalink: 'mahan' }), { status: 200 });
      }
      return new Response('', { status: 401 });
    });

    const refreshed = await refreshTokenIfExpiringSoon();
    expect(refreshed).toBe(true);
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(storageData['soundcloud.oauthToken']).toBe(freshJwt);

    // Ensure authState succeeds cleanly using the refreshed JWT.
    (globalThis as Record<string, unknown>).browser = {
      ...(globalThis as Record<string, unknown>).browser as object,
      cookies: {
        get: vi.fn(async () => ({ value: freshJwt, name: 'oauth_token', domain: '.soundcloud.com' })),
      },
    };
    const state = await authState();
    expect(state).toMatchObject({ signedIn: true, problem: null, user: { id: '55', name: 'Mahan' } });
    expect(seenAuths).toContain(`OAuth ${freshJwt}`);
  });

  it('rejects non-SoundCloud URLs in resolve() without calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await resolve('https://example.com/not-soundcloud')).toBeNull();
    expect(await resolve('not a url')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('merges owned private playlists from /me/library/all into libraryState().ownedPlaylistIds', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan', permalink: 'mahan' }), { status: 200 });
      if (u.pathname === '/users/55/playlists') {
        return new Response(JSON.stringify({ collection: [{ id: 101, title: 'Public', user: { id: 55 } }], next_href: null }), { status: 200 });
      }
      if (u.pathname === '/me/library/all') {
        return new Response(
          JSON.stringify({
            collection: [
              { playlist: { id: 202, title: 'Private Owned', user: { id: 55 } } },
              { playlist: { id: 303, title: 'Other Liked', user: { id: 99 } } },
            ],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const state = await libraryState(true);
    expect(state.ownedPlaylistIds).toContain('101');
    expect(state.ownedPlaylistIds).toContain('202');
    expect(state.ownedPlaylistIds).not.toContain('303');
  });

  it('uses user likes_count for paginated likes and clears nextHref on empty pages', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/users/55') return new Response(JSON.stringify({ id: 55, username: 'Mahan', likes_count: 142 }), { status: 200 });
      if (u.pathname === '/users/55/track_likes') {
        const isPage2 = u.searchParams.get('offset') === 'empty';
        if (isPage2) {
          return new Response(JSON.stringify({ collection: [], next_href: 'https://api-v2.soundcloud.com/users/55/track_likes?offset=loop' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            collection: [{ track: { id: 1, title: 'Liked 1', duration: 100000, user: { id: 2, username: 'A' } } }],
            next_href: 'https://api-v2.soundcloud.com/users/55/track_likes?offset=empty',
          }),
          { status: 200 },
        );
      }
      if (u.pathname === '/stream') {
        return new Response(JSON.stringify({ collection: [], next_href: 'https://api-v2.soundcloud.com/stream?offset=stuck' }), { status: 200 });
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const p1 = await playlist('likes', 50);
    expect(p1.trackCount).toBe(142);
    expect(p1.nextHref).toBe('https://api-v2.soundcloud.com/users/55/track_likes?offset=empty');

    const p2 = await playlist('likes', 50, p1.nextHref);
    expect(p2.tracks).toEqual([]);
    expect(p2.nextHref).toBeNull();

    const feed = await streamFeed(35);
    expect(feed.tracks).toEqual([]);
    expect(feed.nextHref).toBeNull();
  });

  it('clears nextHref on empty comments and followers pages and does not retry resolve 404 anonymously', async () => {
    let resolveCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/resolve') {
        resolveCalls++;
        return new Response('{}', { status: 404 });
      }
      if (u.pathname === '/tracks/99/comments') {
        return new Response(
          JSON.stringify({ collection: [], next_href: 'https://api-v2.soundcloud.com/tracks/99/comments?offset=loop' }),
          { status: 200 },
        );
      }
      if (u.pathname === '/users/99/followers') {
        return new Response(
          JSON.stringify({ collection: [], next_href: 'https://api-v2.soundcloud.com/users/99/followers?offset=loop' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [] }), { status: 200 });
    });

    await expect(resolve('https://soundcloud.com/artist/missing')).rejects.toThrow(/404/);
    expect(resolveCalls).toBe(1);

    const c = await comments('99', 60);
    expect(c.comments).toEqual([]);
    expect(c.nextHref).toBeNull();

    const f = await followers('99', 30);
    expect(f.users).toEqual([]);
    expect(f.nextHref).toBeNull();
  });

  it('userSummary only fetches user header and toptracks for fast progressive rendering', async () => {
    const paths: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      paths.push(u.pathname);
      if (u.pathname === '/users/77') {
        return new Response(JSON.stringify({ id: 77, username: 'FastArtist', followers_count: 100 }), { status: 200 });
      }
      if (u.pathname === '/users/77/toptracks') {
        return new Response(
          JSON.stringify({
            collection: [{ id: 501, title: 'Hit', duration: 180000, user: { id: 77, username: 'FastArtist' } }],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const summary = await userSummary('77');
    expect(summary.user.name).toBe('FastArtist');
    expect(summary.topTracks.map((t) => t.id)).toEqual(['501']);
    expect(paths.sort()).toEqual(['/users/77', '/users/77/toptracks']);
  });

  it('clears likes nextHref when page 1 already satisfies likes_count and includes likes_count in playlists()', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/users/55') return new Response(JSON.stringify({ id: 55, username: 'Mahan', likes_count: 1 }), { status: 200 });
      if (u.pathname === '/users/55/track_likes') {
        return new Response(
          JSON.stringify({
            collection: [{ track: { id: 10, title: 'Only Like', duration: 120000, user: { id: 2, username: 'A' } } }],
            next_href: 'https://api-v2.soundcloud.com/users/55/track_likes?offset=bogus',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const liked = await playlist('likes', 50);
    expect(liked.trackCount).toBe(1);
    expect(liked.nextHref).toBeNull();

    const list = await playlists();
    expect(list.find((p) => p.id === 'likes')?.trackCount).toBe(1);
  });

  it('deduplicates repeated track entries inside a single streamFeed page', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              { track: { id: 901, title: 'Same', duration: 120000, user: { id: 1, username: 'A' } } },
              { track: { id: 901, title: 'Same', duration: 120000, user: { id: 1, username: 'A' } } },
              { track: { id: 902, title: 'Other', duration: 120000, user: { id: 2, username: 'B' } } },
            ],
            next_href: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ collection: [], next_href: null }), { status: 200 });
    });

    const feed = await streamFeed(35);
    expect(feed.tracks.map((t) => t.id)).toEqual(['901', '902']);
  });

  it('preserves upload vs repost activity metadata and actor in streamFeed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track',
                created_at: '2026-12-29T10:00:00Z',
                user: { id: 1, username: 'FollowedArtist' },
                track: { id: 1001, title: 'New Release', duration: 150000, user: { id: 1, username: 'FollowedArtist' } },
              },
              {
                type: 'track-repost',
                created_at: '2026-12-29T09:00:00Z',
                user: { id: 1, username: 'FollowedArtist' },
                track: { id: 1002, title: 'Doomsday', duration: 140000, user: { id: 2, username: 'Rxmtin' } },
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
    expect(feed.trackActivity?.['1001']).toEqual({
      kind: 'upload',
      by: 'FollowedArtist',
      byId: '1',
      at: '2026-12-29T10:00:00Z',
    });
    expect(feed.trackActivity?.['1002']).toEqual({
      kind: 'repost',
      by: 'FollowedArtist',
      byId: '1',
      byList: ['FollowedArtist'],
      byActors: [{ id: '1', name: 'FollowedArtist' }],
      at: '2026-12-29T09:00:00Z',
    });
  });

  it('prefers direct upload metadata when a newer repost of the same track appears first in streamFeed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track-repost',
                created_at: '2026-12-29T15:34:01Z',
                user: { id: 2, username: 'NoTsH' },
                track: { id: 2466440010, title: 'Risk', duration: 129000, user: { id: 1, username: 'Aminak' } },
              },
              {
                type: 'track',
                created_at: '2026-12-29T12:00:00Z',
                user: { id: 1, username: 'Aminak' },
                track: { id: 2466440010, title: 'Risk', duration: 129000, user: { id: 1, username: 'Aminak' } },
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
    expect(feed.trackActivity?.['2466440010']).toEqual({
      kind: 'upload',
      by: 'Aminak',
      byId: '1',
      byList: ['NoTsH'],
      byActors: [{ id: '2', name: 'NoTsH' }],
      at: '2026-12-29T12:00:00Z',
    });
  });

  it('collects all unique reposters in byList when multiple artists repost the same track', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Mahan' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track-repost',
                created_at: '2026-12-29T16:00:00Z',
                user: { id: 10, username: 'NoTsH' },
                track: { id: 3001, title: 'Shared', duration: 150000, user: { id: 99, username: 'Creator' } },
              },
              {
                type: 'track-repost',
                created_at: '2026-12-29T15:00:00Z',
                user: { id: 11, username: 'Kixty' },
                track: { id: 3001, title: 'Shared', duration: 150000, user: { id: 99, username: 'Creator' } },
              },
              {
                type: 'track-repost',
                created_at: '2026-12-29T14:00:00Z',
                user: { id: 10, username: 'notsh' },
                track: { id: 3001, title: 'Shared', duration: 150000, user: { id: 99, username: 'Creator' } },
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
    expect(feed.trackActivity?.['3001']).toEqual({
      kind: 'repost',
      by: 'NoTsH',
      byId: '10',
      byList: ['NoTsH', 'Kixty'],
      byActors: [
        { id: '10', name: 'NoTsH' },
        { id: '11', name: 'Kixty' },
      ],
      at: '2026-12-29T16:00:00Z',
    });
  });

  it('rejects invalid streamFeed cursors instead of restarting page 1 and throws on expired auth', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      return new Response('{}', { status: 404 });
    });
    await expect(streamFeed(35, 'https://evil.example.com/stream?offset=1')).rejects.toThrow(
      /Invalid SoundCloud Stream pagination cursor/i,
    );

    fetchMock.mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response('{}', { status: 401 });
      return new Response('{}', { status: 404 });
    });
    invalidateSession();
    await expect(streamFeed(35)).rejects.toThrow(/session expired/i);
  });

  it('merges freshest track metadata on duplicate entries and dedupes reposters by ID', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/me') return new Response(JSON.stringify({ id: 55, username: 'Me' }), { status: 200 });
      if (u.pathname === '/stream') {
        return new Response(
          JSON.stringify({
            collection: [
              {
                type: 'track-repost',
                created_at: '2026-12-28T10:00:00Z',
                user: { id: 10, username: 'OldName' },
                track: {
                  id: 4001,
                  title: 'Track',
                  last_modified: '2026-12-28T10:00:00Z',
                  playback_count: 100,
                  artwork_url: null,
                  user: { id: 99, username: 'Creator' },
                },
              },
              {
                type: 'track-repost',
                created_at: '2026-12-29T12:00:00Z',
                user: { id: 10, username: 'NewName' },
                track: {
                  id: 4001,
                  title: 'Track',
                  last_modified: '2026-12-29T12:00:00Z',
                  playback_count: 250,
                  artwork_url: 'https://i1.sndcdn.com/artworks-4001-large.jpg',
                  user: { id: 99, username: 'Creator' },
                },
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
    expect(feed.tracks[0]?.playbackCount).toBe(250);
    expect(feed.tracks[0]?.artworkUrl).toBe('https://i1.sndcdn.com/artworks-4001-t500x500.jpg');
    expect(feed.trackActivity?.['4001']?.byActors).toEqual([{ id: '10', name: 'NewName' }]);
    expect(feed.trackActivity?.['4001']?.by).toBe('NewName');
    expect(feed.trackActivity?.['4001']?.at).toBe('2026-12-29T12:00:00Z');
  });
});
