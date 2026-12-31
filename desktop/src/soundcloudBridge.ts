import { BrowserWindow, session } from 'electron';
import { isTokenExpiredOrExpiring, type SessionRefresher, type WebRequestExecutor, type WebRequestResponse } from '../../extension/lib/soundcloud';

const ORIGIN_URL = 'https://soundcloud.com/';
const REFRESH_TIMEOUT_MS = 18_000;
const SOUNDCLOUD_COOKIE_URLS = [
  'https://soundcloud.com/',
  'https://www.soundcloud.com/',
  'https://secure.soundcloud.com/',
];
const CHALLENGE_HOST_RE = /(captcha-delivery\.com|datadome\.co)/i;
const SIGNIN_PATH_RE = /^\/(signin|login|oauth2\/authorize)(\/|$)/i;
const ALLOWED_API_HOST = 'api-v2.soundcloud.com';
/**
 * Timeout contract (paired with `SOUNDCLOUD_WRITE_TIMEOUT_MS` in `app/src/data/soundcloud/api.ts`):
 * - Every serialized write receives a wall-clock budget (`request.timeoutMs ?? DEFAULT_WRITE_BUDGET_MS`,
 *   default 45 s) measured from enqueue time.
 * - Before opening/waiting on the hidden window AND before calling `executeJavaScript`, we check the
 *   remaining budget; if expired, we return `{ status: 0, body: '', abortedBeforeSend: true }` so the
 *   extension neither executes the stale write nor falls back to direct `fetch()` — guaranteeing any
 *   UI rollback is honest and never races a late write.
 * - `REQUEST_TIMEOUT_MS` (15 s) + `PAGE_READY_TIMEOUT_MS` (12 s) + `EXECUTOR_OUTER_GRACE_MS` (2 s)
 *   = 29 s worst case per uncontended write, comfortably inside the 45 s bridge budget and 60 s client timeout.
 */
export const PAGE_READY_TIMEOUT_MS = 12_000;
export const REQUEST_TIMEOUT_MS = 15_000;
export const EXECUTOR_OUTER_GRACE_MS = 2_000;
export const DEFAULT_WRITE_BUDGET_MS = 45_000;
const IDLE_DISPOSE_MS = 90_000;

const FORBIDDEN_FETCH_HEADERS = new Set([
  'user-agent',
  'origin',
  'referer',
  'host',
  'content-length',
  'cookie',
]);

let bridgeWin: BrowserWindow | null = null;
let readyPromise: Promise<boolean> | null = null;
let refreshWin: BrowserWindow | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();
let refreshQueue: Promise<unknown> = Promise.resolve();

function isAllowedApiUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== ALLOWED_API_HOST) return false;
    if (parsed.port && parsed.port !== '443') return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

function isSoundCloudWebUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && /(^|\.)soundcloud\.com$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function destroyWindow(): void {
  clearIdleTimer();
  readyPromise = null;
  const win = bridgeWin;
  bridgeWin = null;
  if (win && !win.isDestroyed()) {
    win.destroy();
  }
}

function scheduleIdleDispose(): void {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    destroyWindow();
  }, IDLE_DISPOSE_MS);
  idleTimer.unref?.();
}

export function resetSoundCloudBridge(): void {
  destroyWindow();
  const rwin = refreshWin;
  refreshWin = null;
  if (rwin && !rwin.isDestroyed()) {
    rwin.destroy();
  }
}

async function ensureReady(): Promise<boolean> {
  if (bridgeWin && !bridgeWin.isDestroyed() && isSoundCloudWebUrl(bridgeWin.webContents.getURL())) {
    return true;
  }
  if (readyPromise) return readyPromise;

  destroyWindow();
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    webPreferences: {
      session: session.defaultSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  bridgeWin = win;
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => {
    if (bridgeWin === win) bridgeWin = null;
    readyPromise = null;
  });

  readyPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok && bridgeWin === win) {
        readyPromise = null;
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), PAGE_READY_TIMEOUT_MS);
    win.webContents.once('did-finish-load', () => {
      finish(isSoundCloudWebUrl(win.webContents.getURL()));
    });
    win.webContents.once('did-fail-load', () => finish(false));
    void win.loadURL(ORIGIN_URL).catch(() => finish(false));
  });

  return readyPromise;
}

/**
 * Executes authenticated SoundCloud write requests (`POST`, `PUT`, `DELETE`)
 * inside a reusable hidden `https://soundcloud.com/` window sharing the app's
 * Electron session, so Chromium sends authentic browser headers (`Origin`,
 * `Referer`, `Sec-Fetch-*`, `Sec-CH-UA`) and all `.soundcloud.com` cookies.
 *
 * Never attempts to solve or bypass any verification challenge: any 401/403
 * response body is returned verbatim to the caller.
 */
async function readFreshSoundCloudTokenCookie(staleToken: string | null): Promise<string | null> {
  const jar = session.defaultSession.cookies;
  for (const cookieUrl of SOUNDCLOUD_COOKIE_URLS) {
    const cookies = (await jar.get({ url: cookieUrl, name: 'oauth_token' }).catch(() => [])) ?? [];
    for (const c of cookies) {
      const value = c.value?.trim().replace(/^"(.*)"$/, '$1').replace(/^OAuth\s+/i, '').trim() || '';
      if (!value || value === staleToken) continue;
      if (isTokenExpiredOrExpiring(value, 0)) continue;
      return value;
    }
  }
  return null;
}

/**
 * Opens the hidden `https://soundcloud.com/` window sharing Electron's default
 * session so SoundCloud's own web app can silently rotate an expiring
 * `oauth_token` JWT using its long-lived browser session.
 *
 * Stops immediately and returns `null` if SoundCloud redirects to sign-in or
 * serves a verification challenge (never attempts to solve or bypass checks).
 */
export const refreshSoundCloudSession: SessionRefresher = (staleToken) => {
  const run = async (): Promise<string | null> => {
    let pollTimer: NodeJS.Timeout | null = null;
    let onCookieChanged: ((_event: Electron.Event, cookie: Electron.Cookie, _cause: string, removed: boolean) => void) | null = null;
    try {
      const alreadyFresh = await readFreshSoundCloudTokenCookie(staleToken);
      if (alreadyFresh) return alreadyFresh;

      if (!refreshWin || refreshWin.isDestroyed()) {
        const win = new BrowserWindow({
          show: false,
          width: 1024,
          height: 768,
          webPreferences: {
            session: session.defaultSession,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false,
          },
        });
        refreshWin = win;
        win.webContents.setAudioMuted(true);
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.on('closed', () => {
          if (refreshWin === win) refreshWin = null;
        });
      }

      const win = refreshWin;
      const freshToken = await new Promise<string | null>((resolve) => {
        let settled = false;
        const onNav = (_e: Electron.Event, url: string) => checkUrl(url);
        const onFail = () => finish(null);
        const onFinishLoad = () => {
          checkUrl(win.webContents.getURL());
          checkCookie();
        };
        const finish = (token: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (pollTimer) clearInterval(pollTimer);
          if (onCookieChanged) session.defaultSession.cookies.removeListener('changed', onCookieChanged);
          if (!win.isDestroyed()) {
            win.webContents.removeListener('did-navigate', onNav);
            win.webContents.removeListener('did-redirect-navigation', onNav);
            win.webContents.removeListener('did-fail-load', onFail);
            win.webContents.removeListener('did-finish-load', onFinishLoad);
          }
          resolve(token);
        };
        const timeout = setTimeout(() => finish(null), REFRESH_TIMEOUT_MS);

        const checkCookie = () => {
          void readFreshSoundCloudTokenCookie(staleToken).then((tok) => {
            if (tok) finish(tok);
          });
        };

        const checkUrl = (rawUrl: string) => {
          if (!rawUrl) return;
          try {
            const parsed = new URL(rawUrl);
            if (CHALLENGE_HOST_RE.test(parsed.hostname) || SIGNIN_PATH_RE.test(parsed.pathname)) {
              finish(null);
            }
          } catch {
            // Ignore non-URL navigation states.
          }
        };

        onCookieChanged = (_event, cookie, _cause, removed) => {
          if (removed) return;
          if (cookie.name === 'oauth_token' && /(^|\.)soundcloud\.com$/i.test(cookie.domain ?? '')) {
            checkCookie();
          }
        };
        session.defaultSession.cookies.on('changed', onCookieChanged);
        win.webContents.on('did-navigate', onNav);
        win.webContents.on('did-redirect-navigation', onNav);
        win.webContents.on('did-fail-load', onFail);
        win.webContents.on('did-finish-load', onFinishLoad);

        pollTimer = setInterval(checkCookie, 500);
        void win.loadURL(ORIGIN_URL).catch(() => finish(null));
      });

      if (freshToken) {
        await session.defaultSession.cookies.flushStore().catch(() => undefined);
      }
      return freshToken;
    } catch {
      return null;
    } finally {
      if (pollTimer) clearInterval(pollTimer);
      if (onCookieChanged) session.defaultSession.cookies.removeListener('changed', onCookieChanged);
      const rwin = refreshWin;
      refreshWin = null;
      if (rwin && !rwin.isDestroyed()) rwin.destroy();
    }
  };

  // Refresh runs on its own low-priority lane so a slow token refresh never blocks
  // user writes past their client timeout and causes false UI rollbacks.
  const next = refreshQueue.then(run, run);
  refreshQueue = next.catch(() => undefined);
  return next;
};

export const executeSoundCloudWebRequest: WebRequestExecutor = (request) => {
  const enqueuedAt = Date.now();
  const budgetMs =
    typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
      ? request.timeoutMs
      : DEFAULT_WRITE_BUDGET_MS;
  const remainingBudget = () => budgetMs - (Date.now() - enqueuedAt);

  const run = async (): Promise<WebRequestResponse | null> => {
    if (!isAllowedApiUrl(request.url)) {
      return { status: 0, body: '', notSent: true };
    }
    if (remainingBudget() <= 0) {
      return { status: 0, body: '', abortedBeforeSend: true };
    }

    clearIdleTimer();
    try {
      const ready = await ensureReady();
      const win = bridgeWin;
      if (remainingBudget() <= 0) {
        return { status: 0, body: '', abortedBeforeSend: true };
      }
      if (!ready || !win || win.isDestroyed()) {
        return { status: 0, body: '', notSent: true };
      }

      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(request.headers)) {
        if (!FORBIDDEN_FETCH_HEADERS.has(k.toLowerCase()) && v.trim()) {
          safeHeaders[k] = v;
        }
      }

      const fetchTimeoutMs = Math.max(1_000, Math.min(REQUEST_TIMEOUT_MS, remainingBudget()));
      const payload = JSON.stringify({
        url: request.url,
        method: request.method,
        headers: safeHeaders,
        body: request.body ?? null,
      });

      const script = `(async () => {
        const req = ${payload};
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), ${fetchTimeoutMs});
        try {
          const init = {
            method: req.method,
            credentials: 'include',
            headers: req.headers,
            signal: ctrl.signal,
          };
          if (req.body !== null && req.method !== 'GET' && req.method !== 'HEAD') {
            init.body = req.body;
          }
          const res = await fetch(req.url, init);
          const body = await res.text().catch(() => '');
          return { status: res.status, body };
        } catch (err) {
          return null;
        } finally {
          clearTimeout(t);
        }
      })()`;

      const result = (await Promise.race([
        win.webContents.executeJavaScript(script, true),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), fetchTimeoutMs + EXECUTOR_OUTER_GRACE_MS)),
      ])) as WebRequestResponse | null;

      await session.defaultSession.cookies.flushStore().catch(() => undefined);
      if (!result || typeof result.status !== 'number') return null;
      return { status: result.status, body: typeof result.body === 'string' ? result.body : '' };
    } catch {
      return null;
    } finally {
      scheduleIdleDispose();
    }
  };

  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  return next;
};
