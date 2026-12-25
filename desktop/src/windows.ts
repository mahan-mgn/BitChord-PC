import { app, BrowserWindow, session, shell } from 'electron';

/**
 * The app's built-in browser: sign-in windows for Google (YouTube Music),
 * Spotify and Discord. They share the app's session, so the cookies a
 * sign-in leaves behind are the ones the bridge reads (browserShim.ts), and
 * they never reach the page.
 */

/** Hosts a sign-in opens inside the app; every other link goes to the system browser. */
const IN_APP_HOSTS = [
  /(^|\.)google\.com$/,
  /(^|\.)youtube\.com$/,
  /(^|\.)gstatic\.com$/,
  /^appleid\.apple\.com$/,
  /(^|\.)facebook\.com$/,
  /^accounts\.spotify\.com$/,
  /^open\.spotify\.com$/,
  /^(www\.)?spotify\.com$/,
  /^(www\.)?soundcloud\.com$/,
  /^secure\.soundcloud\.com$/,
  /^(www\.)?discord\.com$/,
];

export function opensInApp(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && IN_APP_HOSTS.some((host) => host.test(hostname));
  } catch {
    return false;
  }
}

export function openExternally(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') void shell.openExternal(url);
  } catch {
    // Not a URL: nothing to open.
  }
}

/**
 * When a sign-in has finished: the window lands back on the service with its
 * session cookie set, and closes itself (or shows a return button for SoundCloud).
 */
const FINISHED: { start: RegExp; landed: RegExp; cookie: { url: string; name: string }; mode: 'close' | 'return-button' }[] = [
  {
    start: /^https:\/\/accounts\.google\.com\//,
    landed: /^https:\/\/(music|www)\.youtube\.com\//,
    cookie: { url: 'https://music.youtube.com/', name: 'SAPISID' },
    mode: 'close',
  },
  {
    start: /^https:\/\/accounts\.spotify\.com\//,
    landed: /^https:\/\/open\.spotify\.com\//,
    cookie: { url: 'https://open.spotify.com/', name: 'sp_dc' },
    mode: 'close',
  },
  {
    start: /^https:\/\/(www\.)?soundcloud\.com\/signin/i,
    landed: /^https:\/\/(www\.|m\.)?soundcloud\.com\/(?!signin)/i,
    cookie: { url: 'https://soundcloud.com/', name: 'oauth_token' },
    mode: 'return-button',
  },
];

const RETURN_URL = 'bitchord://return-to-app';

function injectReturnBannerScript(returnUrl: string): string {
  return `(() => {
    const id = 'bitchord-sc-return-banner';
    if (document.getElementById(id)) return;
    const rootHost = document.createElement('div');
    rootHost.id = id;
    rootHost.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
    const shadow = rootHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = \`
      <style>
        .card {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 10px 12px 10px 16px;
          border-radius: 9999px;
          background: rgba(18, 18, 20, 0.94);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
          backdrop-filter: blur(14px);
          color: #fff;
        }
        .badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 600;
          white-space: nowrap;
        }
        .check {
          width: 20px;
          height: 20px;
          border-radius: 9999px;
          background: #1db954;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .btn {
          appearance: none;
          border: 0;
          border-radius: 9999px;
          background: #ff5500;
          color: #fff;
          font-size: 13px;
          font-weight: 700;
          padding: 9px 18px;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 0.12s ease, background 0.15s ease;
        }
        .btn:hover { background: #ff6a1f; }
        .btn:active { transform: scale(0.97); }
      </style>
      <div class="card" role="dialog" aria-label="BitChord">
        <span class="badge">
          <span class="check" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
          Signed in to SoundCloud
        </span>
        <button class="btn" type="button">Return to BitChord</button>
      </div>
    \`;
    shadow.querySelector('button')?.addEventListener('click', () => {
      window.location.href = ${JSON.stringify(returnUrl)};
    });
    (document.body || document.documentElement).appendChild(rootHost);
  })();`;
}

const windows = new Map<number, BrowserWindow>();

/**
 * Electron's own user agent, read as this module loads: main.ts imports it
 * before giving everything else Chrome's (app.userAgentFallback).
 */
const electronUserAgent = app.userAgentFallback;

/**
 * Google's sign-in says "This browser or app may not be secure" to a window
 * that claims to be Chrome while its client hints and page say Chromium in an
 * app. Electron's own user agent agrees with them, and Google accepts it.
 */
const isGoogle = (url: string) => {
  try {
    return /(^|\.)google\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

const SOUNDCLOUD_COOKIE_URLS = [
  'https://soundcloud.com/',
  'https://www.soundcloud.com/',
  'https://secure.soundcloud.com/',
];

async function readSoundCloudTokenCookie(): Promise<string | null> {
  for (const cookieUrl of SOUNDCLOUD_COOKIE_URLS) {
    const [cookie] = (await session.defaultSession.cookies?.get?.({ url: cookieUrl, name: 'oauth_token' }).catch(() => [])) ?? [];
    const value = cookie?.value?.trim();
    if (value) return value;
  }
  return null;
}

function syncSignInUserAgent(wc: Electron.WebContents, nextUrl: string): void {
  if (!electronUserAgent) return;
  if (isGoogle(nextUrl)) {
    wc.setUserAgent(electronUserAgent);
  } else if (app.userAgentFallback && app.userAgentFallback !== electronUserAgent) {
    wc.setUserAgent(app.userAgentFallback);
  }
}

export function openBrowserWindow(url: string, parent?: BrowserWindow | null): BrowserWindow {
  const win = new BrowserWindow({
    width: 520,
    height: 760,
    title: 'BitChord',
    autoHideMenuBar: true,
    ...(parent && !parent.isDestroyed() ? { parent } : {}),
    webPreferences: {
      session: session.defaultSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (electronUserAgent && isGoogle(url)) win.webContents.setUserAgent(electronUserAgent);
  const id = win.webContents.id;
  windows.set(id, win);
  win.on('closed', () => windows.delete(id));

  win.webContents.on('will-navigate', (_event, next) => syncSignInUserAgent(win.webContents, next));

  // Popups inside a sign-in (Google's account chooser, "Continue with…") stay in-app with the shared session.
  win.webContents.setWindowOpenHandler(({ url: next }) => {
    if (opensInApp(next)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 500,
          height: 720,
          title: 'BitChord',
          autoHideMenuBar: true,
          parent: win,
          webPreferences: {
            session: session.defaultSession,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    openExternally(next);
    return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (popup, details) => {
    syncSignInUserAgent(popup.webContents, details.url);
    popup.webContents.on('will-navigate', (_event, next) => syncSignInUserAgent(popup.webContents, next));
    popup.webContents.setWindowOpenHandler(({ url: next }) => {
      if (opensInApp(next)) {
        syncSignInUserAgent(popup.webContents, next);
        void popup.loadURL(next);
      } else {
        openExternally(next);
      }
      return { action: 'deny' };
    });
  });

  const finish = FINISHED.find((f) => f.start.test(url));
  if (finish) {
    if (finish.mode === 'close') {
      win.webContents.on('did-navigate', async (_event, landedOn) => {
        if (!finish.landed.test(landedOn)) return;
        const [cookie] = await session.defaultSession.cookies.get(finish.cookie).catch(() => []);
        if (cookie && !win.isDestroyed()) win.close();
      });
    } else {
      let sawNewCookie = false;
      const returnToApp = () => {
        if (!win.isDestroyed()) win.close();
        if (parent && !parent.isDestroyed()) {
          if (parent.isMinimized()) parent.restore();
          parent.show();
          parent.focus();
        }
      };
      win.webContents.on('will-navigate', (event, next) => {
        if (next === RETURN_URL) {
          event.preventDefault();
          returnToApp();
        }
      });

      const maybeShowReturnBanner = async (currentUrl?: string) => {
        if (win.isDestroyed()) return;
        const activeUrl = currentUrl ?? win.webContents.getURL();
        const isSoundCloudPage = /^https:\/\/(www\.|m\.)?soundcloud\.com\//i.test(activeUrl);
        if (!isSoundCloudPage) return;
        if (!finish.landed.test(activeUrl) && !sawNewCookie) return;
        const token = await readSoundCloudTokenCookie();
        if (!token || win.isDestroyed()) return;
        void win.webContents.executeJavaScript(injectReturnBannerScript(RETURN_URL)).catch(() => {});
      };

      const onCookieChanged = (_event: Electron.Event, cookie: Electron.Cookie, _cause: string, removed: boolean) => {
        if (removed || cookie.name !== finish.cookie.name || !/(^|\.)soundcloud\.com$/i.test(cookie.domain ?? '')) return;
        if (!cookie.value?.trim()) return;
        sawNewCookie = true;
        void session.defaultSession.cookies?.flushStore?.().catch(() => undefined);
        void maybeShowReturnBanner();
      };
      session.defaultSession.cookies?.on?.('changed', onCookieChanged);
      win.on('closed', () => {
        session.defaultSession.cookies?.removeListener?.('changed', onCookieChanged);
      });

      win.webContents.on('did-navigate', (_event, landedOn) => void maybeShowReturnBanner(landedOn));
      win.webContents.on('did-navigate-in-page', (_event, landedOn) => void maybeShowReturnBanner(landedOn));
      win.webContents.on('did-finish-load', () => void maybeShowReturnBanner());
    }
  }

  void win.loadURL(url);
  return win;
}

export function browserWindows(): { id: number; url: string }[] {
  return [...windows.entries()]
    .filter(([, win]) => !win.isDestroyed())
    .map(([id, win]) => ({ id, url: win.webContents.getURL() }));
}

export function closeBrowserWindow(id: number): void {
  const win = windows.get(id);
  if (win && !win.isDestroyed()) win.close();
}
