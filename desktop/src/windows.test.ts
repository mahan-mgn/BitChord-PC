import { describe, expect, it, vi } from 'vitest';

const ELECTRON_UA = vi.hoisted(
  () =>
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) BitChord/1.10.0 Chrome/156.0.8078.109 Electron/45.5.0 Safari/537.36',
);
let nextId = 1;
const cookieListeners = new Set<(...args: unknown[]) => void>();
let mockCookies: Array<{ name: string; value: string; domain?: string }> = [];

vi.mock('electron', () => ({
  BrowserWindow: class {
    userAgent: string | null = null;
    closed = false;
    listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    webContents = {
      id: nextId++,
      currentUrl: '',
      wcListeners: new Map<string, Set<(...args: unknown[]) => void>>(),
      setUserAgent: (userAgent: string) => (this.userAgent = userAgent),
      setWindowOpenHandler: () => {},
      on: (event: string, cb: (...args: unknown[]) => void) => {
        const set = this.webContents.wcListeners.get(event) ?? new Set();
        set.add(cb);
        this.webContents.wcListeners.set(event, set);
      },
      getURL: () => this.webContents.currentUrl,
      executeJavaScript: vi.fn(() => Promise.resolve()),
    };
    on(event: string, cb: (...args: unknown[]) => void) {
      const set = this.listeners.get(event) ?? new Set();
      set.add(cb);
      this.listeners.set(event, set);
    }
    close() {
      this.closed = true;
      for (const cb of this.listeners.get('closed') ?? []) cb();
    }
    isDestroyed() {
      return this.closed;
    }
    isMinimized() {
      return false;
    }
    restore() {}
    show() {}
    focus() {}
    loadURL(url: string) {
      this.webContents.currentUrl = url;
      return Promise.resolve();
    }
  },
  app: { userAgentFallback: ELECTRON_UA },
  session: {
    defaultSession: {
      cookies: {
        get: vi.fn(async ({ name }: { name?: string }) => mockCookies.filter((c) => !name || c.name === name)),
        on: (_event: string, cb: (...args: unknown[]) => void) => cookieListeners.add(cb),
        removeListener: (_event: string, cb: (...args: unknown[]) => void) => cookieListeners.delete(cb),
      },
    },
  },
  shell: {},
}));
const { openBrowserWindow, opensInApp } = await import('./windows');
const userAgentOf = (url: string) => (openBrowserWindow(url) as unknown as { userAgent: string | null }).userAgent;

describe('openBrowserWindow', () => {
  it("gives Google's sign-in Electron's own user agent", () => {
    expect(userAgentOf('https://accounts.google.com/ServiceLogin?continue=https://music.youtube.com/')).toBe(ELECTRON_UA);
  });

  it("leaves other sign-ins on the app's Chrome user agent", () => {
    expect(userAgentOf('https://accounts.spotify.com/login')).toBeNull();
    expect(userAgentOf('https://discord.com/login')).toBeNull();
    expect(userAgentOf('https://soundcloud.com/signin')).toBeNull();
  });

  it('injects a Return to BitChord button when SoundCloud login completes and closes on click', async () => {
    mockCookies = [{ name: 'oauth_token', value: 'sc-token-123', domain: '.soundcloud.com' }];
    const parent = {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    };
    const win = openBrowserWindow('https://soundcloud.com/signin', parent as never) as unknown as {
      closed: boolean;
      webContents: {
        currentUrl: string;
        wcListeners: Map<string, Set<(...args: unknown[]) => void>>;
        executeJavaScript: ReturnType<typeof vi.fn>;
      };
    };

    win.webContents.currentUrl = 'https://soundcloud.com/discover';
    for (const cb of win.webContents.wcListeners.get('did-navigate-in-page') ?? []) {
      cb({}, 'https://soundcloud.com/discover');
    }
    await vi.waitFor(() => {
      expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1);
    });
    expect(String(win.webContents.executeJavaScript.mock.calls[0]?.[0])).toContain('Return to BitChord');
    expect(win.closed).toBe(false);

    const preventDefault = vi.fn();
    for (const cb of win.webContents.wcListeners.get('will-navigate') ?? []) {
      cb({ preventDefault }, 'bitchord://return-to-app');
    }
    expect(preventDefault).toHaveBeenCalled();
    expect(win.closed).toBe(true);
    expect(parent.focus).toHaveBeenCalled();
  });

  it('keeps Apple/Facebook SSO in-app and switches to Electron UA when SoundCloud navigates or redirects to Google', () => {
    expect(opensInApp('https://appleid.apple.com/auth/authorize')).toBe(true);
    expect(opensInApp('https://www.facebook.com/login.php')).toBe(true);
    expect(opensInApp('https://accounts.google.de/o/oauth2/auth')).toBe(true);
    expect(opensInApp('https://accounts.google.co.uk/ServiceLogin')).toBe(true);
    expect(opensInApp('https://lh3.googleusercontent.com/avatar')).toBe(true);
    expect(opensInApp('https://www.googleapis.com/oauth2/v3/userinfo')).toBe(true);
    expect(opensInApp('https://m.soundcloud.com/signin')).toBe(true);
    expect(opensInApp('https://geo.captcha-delivery.com/captcha/')).toBe(true);
    expect(opensInApp('https://api-js.datadome.co/tags.js')).toBe(true);
    expect(opensInApp('https://evilgoogle.com/login')).toBe(false);
    expect(opensInApp('https://google.com.evil.org/login')).toBe(false);

    const win = openBrowserWindow('https://soundcloud.com/signin') as unknown as {
      userAgent: string | null;
      webContents: { wcListeners: Map<string, Set<(...args: unknown[]) => void>> };
    };
    expect(win.userAgent).toBeNull();
    for (const cb of win.webContents.wcListeners.get('will-navigate') ?? []) {
      cb({}, 'https://accounts.google.com/o/oauth2/auth');
    }
    expect(win.userAgent).toBe(ELECTRON_UA);

    // Server-side 302 redirect (will-redirect) to a Google ccTLD also switches UA.
    const redirectWin = openBrowserWindow('https://soundcloud.com/signin') as unknown as {
      userAgent: string | null;
      webContents: { wcListeners: Map<string, Set<(...args: unknown[]) => void>> };
    };
    expect(redirectWin.userAgent).toBeNull();
    for (const cb of redirectWin.webContents.wcListeners.get('will-redirect') ?? []) {
      cb({}, 'https://accounts.google.co.uk/o/oauth2/auth');
    }
    expect(redirectWin.userAgent).toBe(ELECTRON_UA);
  });
});
