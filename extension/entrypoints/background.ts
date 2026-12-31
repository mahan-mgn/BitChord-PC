import {
  errorResponse,
  isBridgeRequest,
  EVENTS_PORT,
  type BridgeEvent,
  type BridgeResponse,
  type Capability,
} from '@bitchord/shared/bridge';
import * as discord from '../lib/discord';
import { createCookieWatcher, createDispatcher } from '../lib/dispatch';
import { installRules } from '../lib/rules';
import { isSessionCookie as isSoundCloudSessionCookie } from '../lib/soundcloud';

declare const __SITE_ORIGINS__: string[];

/** Exact origins (port included) allowed to talk to the extension: the site's, and the popup's. */
const ALLOWED_ORIGINS = new Set(__SITE_ORIGINS__);
const OWN_ORIGIN = new URL(browser.runtime.getURL('/')).origin;

/** Grows as each phase lands its methods; Discord only in builds that include it. */
const CAPABILITIES: Capability[] = ['yt', 'yt.auth', 'yt.stats', 'lyrics', 'spotify', 'soundcloud', ...(discord.AVAILABLE ? (['discord'] as const) : [])];

function originOf(sender: Browser.runtime.MessageSender): string | null {
  if (sender.origin) return sender.origin;
  try {
    return sender.url ? new URL(sender.url).origin : null;
  } catch {
    return null;
  }
}

function allowed(sender: Browser.runtime.MessageSender): boolean {
  const origin = originOf(sender);
  return !!origin && (ALLOWED_ORIGINS.has(origin) || (origin === OWN_ORIGIN && sender.id === browser.runtime.id));
}

interface SoundCloudSignInEntry {
  openerTabId?: number;
  openerWindowId?: number;
  sawNewCookie: boolean;
}

const pendingSoundCloudOpeners: Array<{ tabId?: number; windowId?: number }> = [];
const soundCloudSignInTabs = new Map<number, SoundCloudSignInEntry>();

function injectSoundCloudReturnBanner(): void {
  const id = 'bitchord-sc-return-banner';
  if (document.getElementById(id)) return;
  const rootHost = document.createElement('div');
  rootHost.id = id;
  rootHost.style.cssText =
    'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
  const shadow = rootHost.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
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
  `;
  shadow.querySelector('button')?.addEventListener('click', () => {
    const rt = (globalThis as { browser?: { runtime?: { sendMessage?: (m: unknown) => Promise<unknown> } }; chrome?: { runtime?: { sendMessage?: (m: unknown) => void } } }).browser?.runtime ??
      (globalThis as { chrome?: { runtime?: { sendMessage?: (m: unknown) => void } } }).chrome?.runtime;
    if (rt?.sendMessage) {
      Promise.resolve(rt.sendMessage({ type: 'bitchord:scReturnToApp' })).catch(() => window.close());
    } else {
      window.close();
    }
  });
  (document.body || document.documentElement).appendChild(rootHost);
}

async function maybeShowSoundCloudBanner(tabId: number, url?: string): Promise<void> {
  const entry = soundCloudSignInTabs.get(tabId);
  if (!entry || !browser.scripting?.executeScript) return;
  const activeUrl = url ?? (await browser.tabs.get(tabId).catch(() => null))?.url ?? '';
  if (!/^https:\/\/(www\.|m\.)?soundcloud\.com\//i.test(activeUrl)) return;
  const landedOutsideSignin = /^https:\/\/(www\.|m\.)?soundcloud\.com\/(?!signin)/i.test(activeUrl);
  if (!landedOutsideSignin && !entry.sawNewCookie) return;
  const cookie = await browser.cookies.get({ url: 'https://soundcloud.com/', name: 'oauth_token' }).catch(() => null);
  if (!cookie?.value?.trim()) return;
  await browser.scripting
    .executeScript({
      target: { tabId },
      func: injectSoundCloudReturnBanner,
    })
    .catch(() => {});
}

const handle = createDispatcher({
  version: browser.runtime.getManifest().version,
  browser: import.meta.env.FIREFOX ? 'firefox' : 'chromium',
  capabilities: CAPABILITIES,
  broadcast: (event) => broadcast(event),
  onSoundCloudSignIn: (tabId) => {
    const opener = pendingSoundCloudOpeners.shift();
    if (tabId == null) return;
    soundCloudSignInTabs.set(tabId, {
      openerTabId: opener?.tabId,
      openerWindowId: opener?.windowId,
      sawNewCookie: false,
    });
  },
  onSoundCloudChallenge: (challengeUrl) => {
    try {
      const parsed = new URL(challengeUrl);
      if (parsed.protocol !== 'https:' || !/(^|\.)(captcha-delivery\.com|datadome\.co)$/i.test(parsed.hostname)) {
        return;
      }
      broadcast({
        event: 'soundcloud.verification',
        data: {
          status: 'required',
          message:
            'SoundCloud verification required — complete the check in the opened browser tab, then retry your action.',
        },
      });
      void browser.tabs.create({ url: parsed.toString() }).catch(() => {
        broadcast({
          event: 'soundcloud.verification',
          data: {
            status: 'dismissed',
            message:
              'SoundCloud verification is required, but BitChord could not open the verification tab. Open soundcloud.com in your browser, complete the check, and retry.',
          },
        });
      });
    } catch {
      // Ignore malformed challenge URLs.
    }
  },
});

/**
 * One entry point for both transports: validates the envelope and the
 * sender's origin, then answers through `sendResponse`.
 */
function listener(
  message: unknown,
  sender: Browser.runtime.MessageSender,
  sendResponse: (response: BridgeResponse) => void,
): boolean {
  if (!isBridgeRequest(message)) return false;
  if (!allowed(sender)) {
    sendResponse(errorResponse(message.id, 'forbidden', `Origin ${originOf(sender) ?? 'unknown'} isn't allowed.`));
    return false;
  }
  if (message.method === 'soundcloud.signIn') {
    pendingSoundCloudOpeners.push({ tabId: sender.tab?.id, windowId: sender.tab?.windowId });
  }
  handle(message)
    .catch((error: unknown) => {
      if (message.method === 'soundcloud.signIn') pendingSoundCloudOpeners.pop();
      return errorResponse(message.id, 'internal', String(error));
    })
    .then(sendResponse);
  return true; // answering asynchronously
}

// ---- Event ports (Bridge.subscribe) -------------------------------------------

const ports = new Set<Browser.runtime.Port>();

function broadcast(event: BridgeEvent): void {
  for (const port of ports) {
    try {
      port.postMessage(event);
    } catch {
      ports.delete(port);
    }
  }
}

function acceptPort(port: Browser.runtime.Port): void {
  if (port.name !== EVENTS_PORT || !port.sender || !allowed(port.sender)) {
    port.disconnect();
    return;
  }
  ports.add(port);
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    // A hidden tab's port can drop and come back; only a lasting silence means the player is gone.
    clearTimeout(lastPortTimer);
    if (!ports.size) lastPortTimer = setTimeout(() => !ports.size && discord.allPagesClosed(), 30_000);
  });
}

let lastPortTimer: ReturnType<typeof setTimeout> | undefined;

/** A sign-in or sign-out elsewhere in the browser: re-read the accounts and tell the open pages. */
const onCookie = createCookieWatcher(broadcast);
function onCookieChanged({ cookie, removed }: Browser.cookies.CookieChangeInfo): void {
  onCookie(cookie, removed);
  if (!removed && isSoundCloudSessionCookie(cookie) && cookie.value?.trim()) {
    for (const [tabId, entry] of soundCloudSignInTabs) {
      entry.sawNewCookie = true;
      void maybeShowSoundCloudBanner(tabId);
    }
  }
}

export default defineBackground(() => {
  // Dynamic rules persist, but are rewritten on every install and startup so
  // an update that changes them never leaves stale ones behind.
  const refreshRules = () =>
    installRules(__SITE_ORIGINS__).catch((error: unknown) => console.error('BitChord: installing rules failed', error));
  browser.runtime.onInstalled.addListener(refreshRules);
  browser.runtime.onStartup.addListener(refreshRules);

  // Chromium: the page itself, through externally_connectable.
  browser.runtime.onMessageExternal?.addListener(listener);
  browser.runtime.onConnectExternal?.addListener(acceptPort);

  // Firefox: the relay content script on the site's tab, and the popup in
  // both. Only the extension's own scripts can reach onMessage; the sender's
  // URL is the page's origin (or the popup's).
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return false;
    if ((message as { type?: string } | null)?.type === 'bitchord:scReturnToApp') {
      const signInTabId = sender.tab?.id;
      const entry = signInTabId != null ? soundCloudSignInTabs.get(signInTabId) : undefined;
      if (signInTabId != null) soundCloudSignInTabs.delete(signInTabId);
      if (entry?.openerWindowId != null) {
        void browser.windows?.update?.(entry.openerWindowId, { focused: true }).catch(() => {});
      }
      if (entry?.openerTabId != null) {
        void browser.tabs.update(entry.openerTabId, { active: true }).catch(() => {});
      }
      if (signInTabId != null) {
        void browser.tabs.remove(signInTabId).catch(() => {});
      }
      sendResponse({ ok: true });
      return false;
    }
    return listener(message, sender, sendResponse);
  });
  browser.runtime.onConnect.addListener((port) => {
    if (port.sender?.id !== browser.runtime.id) return port.disconnect();
    acceptPort(port);
  });

  browser.tabs.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (!soundCloudSignInTabs.has(tabId)) return;
    if (changeInfo.status === 'complete' || changeInfo.url) {
      void maybeShowSoundCloudBanner(tabId, changeInfo.url ?? tab.url);
    }
  });
  browser.tabs.onRemoved?.addListener((tabId) => {
    soundCloudSignInTabs.delete(tabId);
  });

  browser.cookies.onChanged.addListener(onCookieChanged);

  // Discord's account is written by the connect page as well as here.
  discord.onDiscordState((data) => broadcast({ event: 'discord.state', data }));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.keys(changes).some((key) => key.startsWith('discord.'))) return;
    void discord.discordState().then((data) => broadcast({ event: 'discord.state', data }));
  });
});
