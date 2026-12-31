import type { SoundCloudTrack } from '@bitchord/shared/bridge';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const MAX_LOCAL_HISTORY = 100;

export interface PendingHistoryEntry {
  trackId: string;
  contextUrn?: string | null;
  error: string;
  at: number;
}

interface LocalHistoryState {
  /** Keyed by SoundCloud userId so switching accounts never leaks play history. */
  byUser: Record<string, SoundCloudTrack[]>;
  /** Tracks whose server `recordPlay` returned `ok: false` or failed, awaiting sync/retry. */
  pendingByUser: Record<string, Record<string, PendingHistoryEntry>>;
  record: (userId: string, track: SoundCloudTrack) => void;
  markPending: (userId: string, trackId: string, error: string, contextUrn?: string | null) => void;
  markSynced: (userId: string, trackId: string) => void;
  reconcileWithServer: (userId: string, serverTracks: SoundCloudTrack[]) => void;
  clear: (userId: string) => void;
}

/**
 * Local Recently Played fallback for SoundCloud.
 *
 * SoundCloud's undocumented `POST /me/play-history` currently accepts 2xx
 * responses without reliably reflecting third-party plays inside
 * `GET /me/play-history/tracks`. Persisting plays locally per account and
 * merging them ahead of the server list ensures tracks played inside BitChord
 * immediately appear at the top of Recently Played and survive restarts.
 */
export const useSoundCloudLocalHistory = create<LocalHistoryState>()(
  persist(
    (set) => ({
      byUser: {},
      pendingByUser: {},
      record: (userId, track) => {
        const uid = userId.trim();
        const tid = track.id?.trim();
        if (!uid || !tid) return;
        set((state) => {
          const prev = state.byUser[uid] ?? [];
          const next = [track, ...prev.filter((t) => t.id !== tid)].slice(0, MAX_LOCAL_HISTORY);
          return { byUser: { ...state.byUser, [uid]: next } };
        });
      },
      markPending: (userId, trackId, error, contextUrn) => {
        const uid = userId.trim();
        const tid = trackId.trim();
        if (!uid || !tid) return;
        set((state) => ({
          pendingByUser: {
            ...state.pendingByUser,
            [uid]: {
              ...(state.pendingByUser[uid] ?? {}),
              [tid]: { trackId: tid, contextUrn: contextUrn ?? null, error, at: Date.now() },
            },
          },
        }));
      },
      markSynced: (userId, trackId) => {
        const uid = userId.trim();
        const tid = trackId.trim();
        if (!uid || !tid) return;
        set((state) => {
          const userPending = state.pendingByUser[uid];
          if (!userPending || !(tid in userPending)) return state;
          const nextUser = { ...userPending };
          delete nextUser[tid];
          const nextAll = { ...state.pendingByUser };
          if (Object.keys(nextUser).length === 0) delete nextAll[uid];
          else nextAll[uid] = nextUser;
          return { pendingByUser: nextAll };
        });
      },
      reconcileWithServer: (userId, serverTracks) => {
        const uid = userId.trim();
        if (!uid || serverTracks.length === 0) return;
        set((state) => {
          const userPending = state.pendingByUser[uid];
          if (!userPending) return state;
          const serverIds = new Set(serverTracks.map((t) => t.id));
          let changed = false;
          const nextUser = { ...userPending };
          for (const tid of Object.keys(nextUser)) {
            if (serverIds.has(tid)) {
              delete nextUser[tid];
              changed = true;
            }
          }
          if (!changed) return state;
          const nextAll = { ...state.pendingByUser };
          if (Object.keys(nextUser).length === 0) delete nextAll[uid];
          else nextAll[uid] = nextUser;
          return { pendingByUser: nextAll };
        });
      },
      clear: (userId) => {
        const uid = userId.trim();
        if (!uid) return;
        set((state) => {
          if (!(uid in state.byUser) && !(uid in state.pendingByUser)) return state;
          const rest = { ...state.byUser };
          delete rest[uid];
          const restPending = { ...state.pendingByUser };
          delete restPending[uid];
          return { byUser: rest, pendingByUser: restPending };
        });
      },
    }),
    { name: 'bitchord:sc-recent', version: 1 },
  ),
);

/** Merges local recent plays (newest first) ahead of SoundCloud's server history, deduplicated by track id. */
export function mergeSoundCloudHistory(
  localTracks: SoundCloudTrack[] | undefined,
  serverTracks: SoundCloudTrack[] | undefined,
  limit = 50,
): SoundCloudTrack[] {
  const seen = new Set<string>();
  const merged: SoundCloudTrack[] = [];
  for (const list of [localTracks ?? [], serverTracks ?? []]) {
    for (const track of list) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      merged.push(track);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}
