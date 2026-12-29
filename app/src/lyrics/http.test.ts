// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lyricsGet } from './http';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lyricsGet origin cooldown (BUG-05)', () => {
  it('cools down origins after 401/403/530/5xx responses so subsequent track changes do not spam requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('cooldown-403.example')) return new Response('forbidden', { status: 403 });
      if (url.includes('cooldown-530.example')) return new Response('origin error', { status: 530 });
      if (url.includes('cooldown-502.example')) return new Response('bad gateway', { status: 502 });
      if (url.includes('normal-404.example')) return new Response('not found', { status: 404 });
      return new Response('ok', { status: 200 });
    });

    expect(await lyricsGet('https://cooldown-403.example/a')).toBeNull();
    expect(await lyricsGet('https://cooldown-403.example/b')).toBeNull();
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('cooldown-403.example')).length).toBe(1);

    expect(await lyricsGet('https://cooldown-530.example/a')).toBeNull();
    expect(await lyricsGet('https://cooldown-530.example/b')).toBeNull();
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('cooldown-530.example')).length).toBe(1);

    expect(await lyricsGet('https://cooldown-502.example/a')).toBeNull();
    expect(await lyricsGet('https://cooldown-502.example/b')).toBeNull();
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('cooldown-502.example')).length).toBe(1);

    // 404 means "lyrics not found for this song", NOT a dead/blocked host — must NOT cool down.
    expect(await lyricsGet('https://normal-404.example/song-1')).toBeNull();
    expect(await lyricsGet('https://normal-404.example/song-2')).toBeNull();
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('normal-404.example')).length).toBe(2);
  });
});
