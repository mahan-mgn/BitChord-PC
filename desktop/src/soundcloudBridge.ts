import { BrowserWindow, session } from 'electron';
import type { WebRequestExecutor, WebRequestResponse } from '../../extension/lib/soundcloud';

const ORIGIN_URL = 'https://soundcloud.com/';
const ALLOWED_API_HOST = 'api-v2.soundcloud.com';
const PAGE_READY_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 20_000;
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
let idleTimer: NodeJS.Timeout | null = null;
let queue: Promise<unknown> = Promise.resolve();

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
export const executeSoundCloudWebRequest: WebRequestExecutor = (request) => {
  const run = async (): Promise<WebRequestResponse | null> => {
    let parsed: URL;
    try {
      parsed = new URL(request.url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== ALLOWED_API_HOST) {
      return null;
    }

    clearIdleTimer();
    try {
      const ready = await ensureReady();
      const win = bridgeWin;
      if (!ready || !win || win.isDestroyed()) return null;

      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(request.headers)) {
        if (!FORBIDDEN_FETCH_HEADERS.has(k.toLowerCase()) && v.trim()) {
          safeHeaders[k] = v;
        }
      }

      const payload = JSON.stringify({
        url: request.url,
        method: request.method,
        headers: safeHeaders,
        body: request.body ?? null,
      });

      const script = `(async () => {
        const req = ${payload};
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), ${REQUEST_TIMEOUT_MS});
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
        new Promise<null>((resolve) => setTimeout(() => resolve(null), REQUEST_TIMEOUT_MS + 2_000)),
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

  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
};
