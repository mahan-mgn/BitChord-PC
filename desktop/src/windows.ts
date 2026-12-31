import { app, BrowserWindow, session, shell } from 'electron';

/**
 * The app's built-in browser: sign-in windows for Google (YouTube Music),
 * Spotify and Discord. They share the app's session, so the cookies a
 * sign-in leaves behind are the ones the bridge reads (browserShim.ts), and
 * they never reach the page.
 */

const GOOGLE_HOST = /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/i;

/** Hosts a sign-in opens inside the app; every other link goes to the system browser. */
const IN_APP_HOSTS = [
  GOOGLE_HOST,
  /(^|\.)googleusercontent\.com$/i,
  /(^|\.)googleapis\.com$/i,
  /(^|\.)youtube\.com$/i,
  /(^|\.)gstatic\.com$/i,
  /(^|\.)recaptcha\.net$/i,
  /^appleid\.apple\.com$/i,
  /(^|\.)facebook\.com$/i,
  /^accounts\.spotify\.com$/i,
  /^open\.spotify\.com$/i,
  /^(www\.)?spotify\.com$/i,
  /^(www\.|m\.)?soundcloud\.com$/i,
  /^secure\.soundcloud\.com$/i,
  /(^|\.)sndcdn\.com$/i,
  /(^|\.)datadome\.co$/i,
  /(^|\.)captcha-delivery\.com$/i,
  /^(www\.)?discord\.com$/i,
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
    return GOOGLE_HOST.test(new URL(url).hostname);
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

function attachUserAgentSync(wc: Electron.WebContents): void {
  const onNav = (_event: Electron.Event, next: string) => syncSignInUserAgent(wc, next);
  wc.on('will-navigate', onNav);
  // HTTP 3xx server redirects (e.g. SoundCloud -> accounts.google.com) fire
  // `will-redirect`, not `will-navigate`.
  wc.on('will-redirect', onNav);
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

  attachUserAgentSync(win.webContents);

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
    attachUserAgentSync(popup.webContents);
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

let verificationWin: BrowserWindow | null = null;

function isAllowedChallengeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && /(^|\.)(captcha-delivery\.com|datadome\.co)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

const VERIFICATION_RETURN_URL = 'bitchord://verification-done';

function injectVerificationOverlayScript(challengeUrl: string): string {
  return `(() => {
    const rootId = 'bitchord-sc-verify-root';
    if (document.getElementById(rootId)) return;
    if (document.querySelector('iframe[src*="captcha-delivery.com"]')) return;
    if (!window.__bitchordDdMsgBound) {
      window.__bitchordDdMsgBound = true;
      window.addEventListener('message', (ev) => {
        try {
          const originHost = new URL(ev.origin).hostname;
          if (!/(^|\\.)(captcha-delivery\\.com|datadome\\.co)$/i.test(originHost)) return;
          const data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          if (!data || typeof data.cookie !== 'string') return;
          const match = /(?:^|;\\s*)datadome=([^;\\s]+)/i.exec(data.cookie);
          if (!match || !match[1]) return;
          document.cookie = 'datadome=' + match[1] + '; Domain=.soundcloud.com; Path=/; Max-Age=31536000; Secure; SameSite=Lax';
          const bar = document.getElementById('bitchord-sc-verify-status');
          if (bar) {
            bar.style.background = '#12381f';
            bar.textContent = 'Verification complete — returning to BitChord…';
          }
          window.location.href = ${JSON.stringify(VERIFICATION_RETURN_URL)};
        } catch {}
      });
    }
    const root = document.createElement('div');
    root.id = rootId;
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;background:#111;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
    const bar = document.createElement('div');
    bar.id = 'bitchord-sc-verify-status';
    bar.style.cssText = 'padding:12px 16px;font-size:13px;font-weight:600;background:#1a1a1d;border-bottom:1px solid rgba(255,255,255,0.12);text-align:center;';
    bar.textContent = 'Complete SoundCloud verification below — BitChord will resume automatically.';
    const frame = document.createElement('iframe');
    frame.src = ${JSON.stringify(challengeUrl)};
    frame.style.cssText = 'flex:1;width:100%;border:0;background:#fff;';
    frame.allow = 'fullscreen';
    root.appendChild(bar);
    root.appendChild(frame);
    (document.body || document.documentElement).appendChild(root);
  })();`;
}

/**
 * Opens a single visible verification window on `https://soundcloud.com/`
 * hosting the DataDome challenge URL in an iframe so the user can complete
 * verification directly, cookies persist onto `.soundcloud.com`, and the
 * window closes automatically to return to BitChord.
 */
export function openSoundCloudVerificationWindow(
  challengeUrl: string,
  parent?: BrowserWindow | null,
  onCookieUpdated?: () => void,
  onResult?: (status: 'completed' | 'dismissed') => void,
): BrowserWindow | null {
  if (!isAllowedChallengeUrl(challengeUrl)) {
    onResult?.('dismissed');
    return null;
  }
  if (verificationWin && !verificationWin.isDestroyed()) {
    verificationWin.show();
    verificationWin.focus();
    return verificationWin;
  }

  let initialDatadome: string | null = null;
  let initialDatadomeReady = false;
  let completed = false;
  let resultReported = false;
  const reportResult = (status: 'completed' | 'dismissed') => {
    if (resultReported) return;
    resultReported = true;
    onResult?.(status);
  };
  void session.defaultSession.cookies
    .get({ url: 'https://soundcloud.com/', name: 'datadome' })
    .then(([c]) => {
      initialDatadome = c?.value ?? null;
    })
    .catch(() => undefined)
    .finally(() => {
      initialDatadomeReady = true;
    });

  const win = new BrowserWindow({
    width: 540,
    height: 700,
    title: 'SoundCloud Verification',
    autoHideMenuBar: true,
    ...(parent && !parent.isDestroyed() ? { parent } : {}),
    webPreferences: {
      session: session.defaultSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  verificationWin = win;

  let closing = false;
  let closeTimer: NodeJS.Timeout | null = null;
  const finishAndReturn = () => {
    if (closing) return;
    closing = true;
    completed = true;
    void session.defaultSession.cookies.flushStore().catch(() => undefined);
    onCookieUpdated?.();
    closeTimer = setTimeout(() => {
      if (!win.isDestroyed()) win.close();
      if (parent && !parent.isDestroyed()) {
        if (parent.isMinimized()) parent.restore();
        parent.show();
        parent.focus();
      }
      reportResult('completed');
    }, 350);
  };

  win.webContents.setWindowOpenHandler(({ url: next }) => {
    openExternally(next);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, next) => {
    if (next === VERIFICATION_RETURN_URL) {
      event.preventDefault();
      finishAndReturn();
    }
  });

  const onCookieChanged = (_event: Electron.Event, cookie: Electron.Cookie, _cause: string, removed: boolean) => {
    if (removed || cookie.name !== 'datadome' || !/(^|\.)soundcloud\.com$/i.test(cookie.domain ?? '')) return;
    if (!initialDatadomeReady || !cookie.value?.trim() || cookie.value === initialDatadome) return;
    initialDatadome = cookie.value;
    completed = true;
    void session.defaultSession.cookies.flushStore().catch(() => undefined);
    onCookieUpdated?.();
  };

  session.defaultSession.cookies?.on?.('changed', onCookieChanged);
  win.on('closed', () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    session.defaultSession.cookies?.removeListener?.('changed', onCookieChanged);
    if (verificationWin === win) verificationWin = null;
    reportResult(completed ? 'completed' : 'dismissed');
  });

  const injectIfReady = () => {
    if (win.isDestroyed()) return;
    const current = win.webContents.getURL();
    if (/^https:\/\/(www\.)?soundcloud\.com\//i.test(current)) {
      void win.webContents.executeJavaScript(injectVerificationOverlayScript(challengeUrl)).catch(() => undefined);
    }
  };
  win.webContents.on('dom-ready', injectIfReady);
  win.webContents.on('did-finish-load', injectIfReady);

  void win.loadURL('https://soundcloud.com/');
  return win;
}
