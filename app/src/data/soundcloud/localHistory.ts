import type { SoundCloudTrack } from '@bitchord/shared/bridge';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const MAX_LOCAL_HISTORY = 100;

interface LocalHistoryState {
  /** Keyed by SoundCloud userId so switching accounts never leaks play history. */
  byUser: Record<string, SoundCloudTrack[]>;
  record: (userId: string, track: SoundCloudTrack) => void;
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
      clear: (userId) => {
        const uid = userId.trim();
        if (!uid) return;
        set((state) => {
          if (!(uid in state.byUser)) return state;
          const rest = { ...state.byUser };
          delete rest[uid];
          return { byUser: rest };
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
