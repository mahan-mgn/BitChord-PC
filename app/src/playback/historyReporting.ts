import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DetectedExtension, SoundCloudAuthState, SoundCloudTrack } from '@bitchord/shared/bridge';
import {
  getSoundCloudTrackMeta,
  isSoundCloudKey,
  recordSoundCloudPlay,
  soundCloudTrackIdOf,
} from '@/data/soundcloud/api';
import { useSoundCloudLocalHistory } from '@/data/soundcloud/localHistory';
import { getBridge } from '@/extension/bridge';
import { extensionQueryKey } from '@/extension/useExtension';
import { soundCloudAuthQueryKey, soundCloudSupported } from '@/extension/useSoundCloudAuth';
import { ensureYtAuth } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import type { QueueSource } from '@/playback/queue/timeline';
import { getAudio, isRestoredPlayback, onTrackEnded, usePlayer } from '@/state/player';
import { getActiveExclusivePlayheadSec } from '@/playback/exclusiveTransport';
import { getSignedInnertube } from './youtube/innertube';
import { trackLog } from './trackLog';

/** Where the song in front is: Bit-Perfect's hardware clock while it plays, else the element. */
const readSec = () => getActiveExclusivePlayheadSec() ?? getAudio()?.currentTime;

/** Settings › Share Listening Activity: whether plays go to the account's YouTube Music history. On by default, as on the phone. */
export const useHistorySettings = create<{ share: boolean; setShare: (on: boolean) => void }>()(
  persist((set) => ({ share: true, setShare: (share) => set({ share }) }), { name: 'bitchord:history', version: 1 }),
);

/**
 * Registers plays in the signed-in account's YouTube Music history, as the
 * phone does (PlaybackTracker.kt), so Recently Played and the
 * recommendations follow what's played here too. One play is three pings,
 * all with one client-playback-nonce:
 *
 *  - `videostatsPlaybackUrl` once the track is audible: this makes the entry;
 *  - `atrUrl` a few seconds in: the play happened, it didn't only start;
 *  - `videostatsWatchtimeUrl` every 30 s of new audio and once at the end:
 *    an entry with no watchtime reads as a skip.
 *
 * The URLs come from a signed-in WEB_REMIX /player call, which only includes
 * them when it quotes the current player's signatureTimestamp. The calls and
 * the pings go through the extension, which signs them as the account; the
 * page never sees the cookies. Best effort: nothing here touches playback.
 */

const REPORT_INTERVAL_SEC = 30;
const DEFAULT_ATR_SEC = 5;
const OPEN_ATTEMPTS = 3;
const OPEN_RETRY_MS = 2_000;
const SAMPLE_MS = 5_000;
const SC_MIN_PLAY_MS = 1_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CPN_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';

interface Tracking {
  playback: string;
  watchtime: string | null;
  atr: string | null;
  atrAfterSec: number;
}

interface Session {
  videoId: string;
  cpn: string;
  tracking: Tracking;
  /** Seconds already reported, and the most a report in flight will cover. */
  reported: number;
  flushingTo: number;
  atrSent: boolean;
  /** The furthest point heard, for the closing report. */
  heard: number;
}

const newCpn = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => CPN_ALPHABET[b & 63]).join('');

function extensionSupportsStats(): boolean {
  const detected = queryClient.getQueryData<DetectedExtension | null>(extensionQueryKey);
  return !!detected?.info.capabilities.includes('yt.stats');
}

type Raw = Record<string, unknown>;
const baseUrl = (tracking: Raw, key: string) => ((tracking[key] as Raw | undefined)?.baseUrl as string | undefined) ?? null;

/** The tracking block for one play; null when YouTube declines to issue one (a verdict, not a failure). */
async function fetchTracking(videoId: string): Promise<Tracking | null> {
  const yt = await getSignedInnertube();
  const signatureTimestamp = yt.session.player?.signature_timestamp;
  if (!signatureTimestamp) throw new Error('no signature timestamp yet');
  const response = await yt.actions.execute('/player', {
    videoId,
    contentCheckOk: true,
    racyCheckOk: true,
    playbackContext: {
      contentPlaybackContext: {
        html5Preference: 'HTML5_PREF_WANTS',
        referer: `https://music.youtube.com/watch?v=${videoId}`,
        signatureTimestamp,
      },
    },
    client: 'YTMUSIC',
  });
  const data = response.data as Raw;
  const tracking = data.playbackTracking as Raw | undefined;
  const playback = tracking && baseUrl(tracking, 'videostatsPlaybackUrl');
  if (!tracking || !playback) {
    const status = data.playabilityStatus as Raw | undefined;
    trackLog.w(`history: no playbackTracking for ${videoId} (${String(status?.status)}, ${String(status?.reason ?? '')})`);
    return null;
  }
  const atrAfter = Number((tracking.atrUrl as Raw | undefined)?.elapsedMediaTimeSeconds);
  return {
    playback,
    watchtime: baseUrl(tracking, 'videostatsWatchtimeUrl'),
    atr: baseUrl(tracking, 'atrUrl'),
    atrAfterSec: Number.isFinite(atrAfter) && atrAfter > 0 ? atrAfter : DEFAULT_ATR_SEC,
  };
}

/** What the web client says about itself on every stats ping (Innertube.pingStats). */
async function statsUrl(base: string, cpn: string, extra: Record<string, string> = {}, bare = false): Promise<string> {
  const url = new URL(base);
  if (!bare) {
    const yt = await getSignedInnertube();
    const { Constants } = await import('youtubei.js/web');
    const client = yt.session.context.client;
    const params: Record<string, string> = {
      ver: '2',
      c: 'WEB_REMIX',
      cver: Constants.CLIENTS.YTMUSIC.VERSION,
      cplayer: 'UNIPLAYER',
      hl: (client.hl ?? 'en').replace('-', '_'),
      cr: client.gl ?? 'US',
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  }
  url.searchParams.set('cpn', cpn);
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  return url.toString();
}

async function ping(url: string): Promise<number> {
  const bridge = getBridge();
  if (!bridge) throw new Error('no extension');
  const yt = await getSignedInnertube();
  const visitor = yt.session.context.client.visitorData;
  const response = await bridge.call('yt.fetch', {
    url,
    method: 'GET',
    headers: visitor ? { 'X-Goog-Visitor-Id': visitor } : {},
    auth: true,
  });
  if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
  return response.status;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let session: Session | null = null;
let opening: string | null = null;
let scSession: { videoId: string; recorded: boolean; pendingFlush?: boolean } | null = null;
let scTimer: ReturnType<typeof setTimeout> | null = null;
let scRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function soundCloudContextUrn(source?: QueueSource | null): string | null {
  if (!source?.id?.startsWith('soundcloud:')) return null;
  const raw = source.id.slice('soundcloud:'.length);
  if (source.type === 'playlist') {
    if (!raw || raw === 'likes') return null;
    if (raw.startsWith('soundcloud:')) return raw;
    if (/^\d+$/.test(raw)) return `soundcloud:playlists:${raw}`;
    return null;
  }
  if (source.type === 'artist' && /^\d+$/.test(raw)) {
    return `soundcloud:users:${raw}`;
  }
  return null;
}

function clearSoundCloudTimer(): void {
  if (scTimer !== null) {
    clearTimeout(scTimer);
    scTimer = null;
  }
}

function closeSoundCloud(): void {
  clearSoundCloudTimer();
  scSession = null;
}

async function flushSoundCloudPlay(videoId: string): Promise<void> {
  if (scSession?.videoId !== videoId || scSession.recorded) return;
  const state = usePlayer.getState();
  if (state.nowPlaying?.videoId !== videoId) return;
  // If playback is temporarily buffering when the 1s timer fires, keep the session
  // unrecorded so `sample()` flushes it as soon as `status === 'playing'` resumes.
  if (state.status === 'buffering') {
    scSession.pendingFlush = true;
    return;
  }
  if (state.status !== 'playing') return;
  if (getAudio()?.ended || isRestoredPlayback() || !useHistorySettings.getState().share) return;
  const trackId = soundCloudTrackIdOf(videoId);
  if (!trackId) return;

  scSession.recorded = true;
  scSession.pendingFlush = false;
  const scAuth = queryClient.getQueryData<SoundCloudAuthState>(soundCloudAuthQueryKey);
  const scUserId = scAuth?.signedIn ? scAuth.user?.id : null;
  if (scUserId && state.nowPlaying) {
    const cached = getSoundCloudTrackMeta(videoId);
    const localTrack: SoundCloudTrack = cached ?? {
      id: trackId,
      title: state.nowPlaying.title,
      artist: state.nowPlaying.artist || 'SoundCloud',
      artistId: null,
      artistAvatarUrl: null,
      artworkUrl: state.nowPlaying.artworkUrl ?? null,
      durationSec: state.nowPlaying.durationSec ?? null,
      permalinkUrl: null,
      genre: null,
      playbackCount: null,
      snipped: false,
    };
    useSoundCloudLocalHistory.getState().record(scUserId, localTrack);
  }

  const contextUrn = soundCloudContextUrn(state.queue?.[state.index]?.source);
  for (let attempt = 1; attempt <= OPEN_ATTEMPTS; attempt++) {
    if (scSession?.videoId !== videoId) return;
    try {
      const res = await recordSoundCloudPlay(trackId, contextUrn);
      if (scSession?.videoId !== videoId) return;
      if (!res.ok) {
        const msg = 'SoundCloud declined to record this play (ok: false)';
        trackLog.w(`history: SoundCloud play ${trackId} ${msg} (attempt ${attempt}/${OPEN_ATTEMPTS})`);
        if (scUserId) useSoundCloudLocalHistory.getState().markPending(scUserId, trackId, msg, contextUrn);
        if (attempt < OPEN_ATTEMPTS) {
          await sleep(OPEN_RETRY_MS);
          continue;
        }
        return;
      }
      if (scUserId) useSoundCloudLocalHistory.getState().markSynced(scUserId, trackId);
      trackLog.i(`history: SoundCloud play registered for ${trackId}`);
      if (scRefreshTimer !== null) clearTimeout(scRefreshTimer);
      scRefreshTimer = setTimeout(() => {
        scRefreshTimer = null;
        void queryClient.invalidateQueries({ queryKey: ['soundcloud', 'library', 'history'] });
      }, 1_500);
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const outcomeUnknown = /outcome is unknown|timed?\s*out/i.test(reason);
      trackLog.w(`history: SoundCloud play ${trackId} failed (attempt ${attempt}/${OPEN_ATTEMPTS}): ${reason}`);
      if (scUserId) useSoundCloudLocalHistory.getState().markPending(scUserId, trackId, reason, contextUrn);
      if (outcomeUnknown || attempt >= OPEN_ATTEMPTS) return;
      await sleep(OPEN_RETRY_MS);
    }
  }
}

/** Manually retries any SoundCloud plays that returned `ok: false` or failed to sync. */
export async function retryPendingSoundCloudPlays(userId: string): Promise<{ synced: number; failed: number }> {
  const entries = Object.values(useSoundCloudLocalHistory.getState().pendingByUser[userId] ?? {});
  let synced = 0;
  let failed = 0;
  for (const entry of entries) {
    try {
      const res = await recordSoundCloudPlay(entry.trackId, entry.contextUrn);
      if (res.ok) {
        useSoundCloudLocalHistory.getState().markSynced(userId, entry.trackId);
        synced++;
      } else {
        useSoundCloudLocalHistory.getState().markPending(userId, entry.trackId, 'SoundCloud declined to record this play (ok: false)', entry.contextUrn);
        failed++;
      }
    } catch (error) {
      useSoundCloudLocalHistory.getState().markPending(
        userId,
        entry.trackId,
        error instanceof Error ? error.message : String(error),
        entry.contextUrn,
      );
      failed++;
    }
  }
  if (synced > 0) {
    void queryClient.invalidateQueries({ queryKey: ['soundcloud', 'library', 'history'] });
  }
  return { synced, failed };
}

async function open(videoId: string): Promise<void> {
  for (let attempt = 1; attempt <= OPEN_ATTEMPTS; attempt++) {
    if (opening !== videoId) return;
    try {
      const tracking = await fetchTracking(videoId);
      if (!tracking || opening !== videoId) return;
      const cpn = newCpn();
      const playbackUrl = await statsUrl(tracking.playback, cpn);
      if (opening !== videoId || usePlayer.getState().status !== 'playing' || getAudio()?.ended || isRestoredPlayback()) {
        return;
      }
      const status = await ping(playbackUrl);
      if (opening !== videoId) return;
      session = { videoId, cpn, tracking, reported: 0, flushingTo: 0, atrSent: false, heard: 0 };
      trackLog.i(`history: play registered for ${videoId} (HTTP ${status})`);
      // Recently Played on Home reads that history.
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['music', 'library', 'recent'] }), 3_000);
      return;
    } catch (error) {
      trackLog.w(`history: registering ${videoId} failed (attempt ${attempt}/${OPEN_ATTEMPTS}): ${String(error)}`);
      if (attempt < OPEN_ATTEMPTS) await sleep(OPEN_RETRY_MS);
    }
  }
}

async function flush(target: Session, seconds: number, final = false): Promise<void> {
  if (!target.tracking.watchtime) return;
  // A closing report is worth sending even at a position already covered: it's the final=1 that counts.
  if (!final && seconds <= target.reported) return;
  target.flushingTo = Math.max(target.flushingTo, seconds);
  const s = String(Math.floor(seconds));
  try {
    await ping(
      await statsUrl(target.tracking.watchtime, target.cpn, {
        st: '0',
        et: s,
        cmt: s,
        state: final ? 'paused' : 'playing',
        ...(final && { final: '1' }),
      }),
    );
    target.reported = Math.max(target.reported, seconds);
  } catch (error) {
    trackLog.w(`history: watchtime ${s}s for ${target.videoId} failed: ${String(error)}`);
  }
}

/** Ends the current play, reporting how far it got. */
function close(): void {
  const closing = session;
  session = null;
  if (closing) void flush(closing, closing.heard, true);
}

function sample(): void {
  const { nowPlaying, status } = usePlayer.getState();
  const videoId = nowPlaying?.videoId ?? null;
  if (session && session.videoId !== videoId) close();
  if (scSession && scSession.videoId !== videoId) closeSoundCloud();
  if (!videoId) return;
  if (status === 'paused') {
    if (session && session.videoId === videoId) {
      const sec = readSec();
      if (sec !== undefined) session.heard = Math.max(session.heard, sec);
      void flush(session, session.heard);
    }
    if (scSession && scSession.videoId === videoId && !scSession.recorded) {
      closeSoundCloud();
    }
    return;
  }
  if (status !== 'playing') return;

  if (isSoundCloudKey(videoId)) {
    if (scSession?.videoId === videoId) {
      if (scSession.pendingFlush && !scSession.recorded && !scTimer) {
        void flushSoundCloudPlay(videoId);
      }
      return;
    }
    const currentAudio = getAudio();
    if (currentAudio?.ended || isRestoredPlayback()) return;
    if (!useHistorySettings.getState().share || !soundCloudSupported()) return;
    scSession = { videoId, recorded: false, pendingFlush: false };
    const elapsedMs = Math.max(0, (readSec() ?? 0) * 1_000);
    const waitMs = Math.max(0, SC_MIN_PLAY_MS - elapsedMs);
    if (waitMs === 0) {
      void flushSoundCloudPlay(videoId);
    } else {
      scTimer = setTimeout(() => {
        scTimer = null;
        void flushSoundCloudPlay(videoId);
      }, waitMs);
    }
    return;
  }

  if (!session) {
    const currentAudio = getAudio();
    if (currentAudio?.ended || isRestoredPlayback()) return;
    if (opening === videoId || !VIDEO_ID.test(videoId)) return;
    if (!useHistorySettings.getState().share || !extensionSupportsStats()) return;
    opening = videoId;
    void ensureYtAuth()
      .then((auth) => (auth.signedIn ? open(videoId) : undefined))
      .catch(() => undefined)
      .finally(() => {
        if (opening === videoId) opening = null;
      });
    return;
  }

  const position = readSec();
  if (position === undefined) return;
  session.heard = Math.max(session.heard, position);
  const current = session;
  if (!current.atrSent && position >= current.tracking.atrAfterSec && current.tracking.atr) {
    current.atrSent = true;
    // Its base URL already carries ver, c and cver; it goes as it is, with the nonce.
    void statsUrl(current.tracking.atr, current.cpn, {}, true)
      .then(ping)
      .catch((error: unknown) => trackLog.w(`history: atr for ${current.videoId} failed: ${String(error)}`));
  }
  if (position - Math.max(current.reported, current.flushingTo) >= REPORT_INTERVAL_SEC) void flush(current, position);
}

/** Runs for the app's lifetime (AppShell). */
export function startHistoryReporting(): () => void {
  const offPlayer = usePlayer.subscribe((state, before) => {
    if (state.nowPlaying?.videoId !== before.nowPlaying?.videoId || state.status !== before.status) sample();
  });
  // Switched off mid-play: this play stops being reported, as if it had never been shared.
  const offSettings = useHistorySettings.subscribe((state) => {
    if (!state.share) {
      session = null;
      opening = null;
      closeSoundCloud();
    }
  });
  // Played to the end: closed here, as the phone's track transition closes it. A repeat-one
  // loop keeps the same video, so it is only a new play this way, and the queue's last song
  // gets its closing report instead of reading as abandoned at the last 30 s sample.
  const offEnded = onTrackEnded(() => {
    const sec = readSec();
    if (session && sec !== undefined) session.heard = Math.max(session.heard, sec);
    close();
    closeSoundCloud();
  });
  const timer = setInterval(sample, SAMPLE_MS);
  const onHide = () => {
    if (document.visibilityState === 'hidden' && session) void flush(session, session.heard);
  };
  const onUnload = () => {
    const sec = readSec();
    if (session && sec !== undefined) session.heard = Math.max(session.heard, sec);
    close();
    closeSoundCloud();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('beforeunload', onUnload);
  return () => {
    offPlayer();
    offSettings();
    offEnded();
    clearInterval(timer);
    if (scRefreshTimer !== null) {
      clearTimeout(scRefreshTimer);
      scRefreshTimer = null;
    }
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('beforeunload', onUnload);
    close();
    closeSoundCloud();
  };
}
