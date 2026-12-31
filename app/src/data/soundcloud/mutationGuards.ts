import type {
  SoundCloudLibraryState,
  SoundCloudPlaylist,
  SoundCloudStreamActivity,
  SoundCloudStreamFeedResult,
  SoundCloudStreamReposter,
  SoundCloudTrack,
  SoundCloudUser,
} from '@bitchord/shared/bridge';
import { useSyncExternalStore } from 'react';

export const SOUNDCLOUD_MUTATION_GUARD_TTL_MS = 60_000;
export const TEMP_PLAYLIST_PREFIX = 'temp-sc-pl-';

interface GuardEntry<T> {
  value: T;
  seq: number;
  expiresAt: number;
  confirmed: boolean;
}

interface CountGuard {
  /** Expected delta relative to the baseline value when the guard was recorded. */
  targetDelta: number;
  /** The count observed right BEFORE the mutation was applied (if known). */
  baselineCount: number | null;
  seq: number;
  expiresAt: number;
}

export interface PlaylistMetaGuardValue {
  title?: string;
  description?: string;
  sharing?: 'public' | 'private';
}

export interface PlaylistTracksGuardValue {
  added: Map<string, SoundCloudTrack | null>;
  removed: Set<string>;
  order?: string[];
  /** Total delta relative to the playlist's uncached server trackCount, if detail wasn't cached. */
  uncachedDelta: number;
  artworkHint?: string | null;
}

let seqCounter = 0;
export function nextSoundCloudMutationSeq(): number {
  seqCounter += 1;
  return seqCounter;
}

const trackLikeGuards = new Map<string, GuardEntry<{ liked: boolean; meta: SoundCloudTrack | null }>>();
const trackRepostGuards = new Map<string, GuardEntry<{ reposted: boolean; meta: SoundCloudTrack | null }>>();
const playlistLikeGuards = new Map<string, GuardEntry<{ liked: boolean; meta: SoundCloudPlaylist | null }>>();
const playlistRepostGuards = new Map<string, GuardEntry<{ reposted: boolean; meta: SoundCloudPlaylist | null }>>();
const followGuards = new Map<string, GuardEntry<{ following: boolean; meta: SoundCloudUser | null }>>();

const trackLikesCountGuards = new Map<string, CountGuard>();
const trackRepostsCountGuards = new Map<string, CountGuard>();
const playlistLikesCountGuards = new Map<string, CountGuard>();
const playlistRepostsCountGuards = new Map<string, CountGuard>();
const userFollowersCountGuards = new Map<string, CountGuard>();
const userFollowingsCountGuards = new Map<string, CountGuard>();

const deletedPlaylistGuards = new Map<string, GuardEntry<true>>();
const createdPlaylistGuards = new Map<string, GuardEntry<SoundCloudPlaylist>>();
const pendingTempPlaylists = new Map<string, SoundCloudPlaylist>();
const tempToRealPlaylistIds = new Map<string, string>();
const failedTempPlaylistIds = new Set<string>();
const tempPlaylistListeners = new Set<() => void>();

const playlistMetaGuards = new Map<string, GuardEntry<PlaylistMetaGuardValue>>();
const playlistTracksGuards = new Map<string, GuardEntry<PlaylistTracksGuardValue>>();

function emitTempPlaylistChange(): void {
  for (const listener of tempPlaylistListeners) listener();
}

function subscribeTempPlaylistMap(listener: () => void): () => void {
  tempPlaylistListeners.add(listener);
  return () => tempPlaylistListeners.delete(listener);
}

function pruneMap<T>(map: Map<string, { expiresAt: number }>): void {
  if (map.size === 0) return;
  const now = Date.now();
  for (const [k, v] of map) {
    if (v.expiresAt <= now) map.delete(k);
  }
}

function getActive<T>(map: Map<string, GuardEntry<T>>, id: string): GuardEntry<T> | undefined {
  const entry = map.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(id);
    return undefined;
  }
  return entry;
}

function getActiveCount(map: Map<string, CountGuard>, id: string): CountGuard | undefined {
  const entry = map.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(id);
    return undefined;
  }
  return entry;
}

function recordCountGuard(
  map: Map<string, CountGuard>,
  id: string,
  seq: number,
  delta: number,
  currentCount: number | null | undefined,
): void {
  if (delta === 0) return;
  const existing = getActiveCount(map, id);
  const baselineCount = existing?.baselineCount ?? (typeof currentCount === 'number' ? currentCount : null);
  const targetDelta = (existing?.targetDelta ?? 0) + delta;
  map.set(id, {
    targetDelta,
    baselineCount,
    seq,
    expiresAt: Date.now() + SOUNDCLOUD_MUTATION_GUARD_TTL_MS,
  });
}

function releaseCountGuard(map: Map<string, CountGuard>, id: string, seq: number, revertDelta: number): void {
  const existing = getActiveCount(map, id);
  if (!existing) return;
  if (existing.seq === seq) {
    const nextDelta = existing.targetDelta + revertDelta;
    if (nextDelta === 0) map.delete(id);
    else map.set(id, { ...existing, targetDelta: nextDelta });
    return;
  }
  // A newer mutation superseded this one; still remove our delta contribution if it hasn't expired.
  const nextDelta = existing.targetDelta + revertDelta;
  if (nextDelta === 0) map.delete(id);
  else map.set(id, { ...existing, targetDelta: nextDelta });
}

function applyCountGuard(
  map: Map<string, CountGuard>,
  id: string,
  serverCount: number | null | undefined,
): number | null | undefined {
  const entry = getActiveCount(map, id);
  if (!entry || typeof serverCount !== 'number' || entry.targetDelta === 0) return serverCount;
  // If server returned the stale baseline count, project the expected delta.
  if (entry.baselineCount !== null && serverCount === entry.baselineCount) {
    return Math.max(0, entry.baselineCount + entry.targetDelta);
  }
  // If server is still behind our expected value after a positive increment, keep the expected floor;
  // if server moved past baseline in the right direction, trust server.
  return serverCount;
}

function expiresAt(): number {
  return Date.now() + SOUNDCLOUD_MUTATION_GUARD_TTL_MS;
}

function toggleId(ids: string[], id: string, present: boolean): string[] {
  const has = ids.includes(id);
  if (present && has) return ids;
  if (!present && !has) return ids;
  return present ? [...ids, id] : ids.filter((x) => x !== id);
}

function prependUnique<T extends { id: string }>(items: T[], item: T): T[] {
  return [item, ...items.filter((x) => x.id !== item.id)];
}

function removeById<T extends { id: string }>(items: T[], id: string): T[] {
  if (!items.some((x) => x.id === id)) return items;
  return items.filter((x) => x.id !== id);
}

function upsertPlaylistAfterLikes(list: SoundCloudPlaylist[], entry: SoundCloudPlaylist): SoundCloudPlaylist[] {
  const without = list.filter((p) => p.id !== entry.id);
  const likesIdx = without.findIndex((p) => p.id === 'likes');
  if (likesIdx >= 0) {
    return [...without.slice(0, likesIdx + 1), entry, ...without.slice(likesIdx + 1)];
  }
  return [entry, ...without];
}

// ---------------------------------------------------------------------------
// Temp playlist ID helpers
// ---------------------------------------------------------------------------

export function createTempSoundCloudPlaylistId(): string {
  return `${TEMP_PLAYLIST_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isTempSoundCloudPlaylistId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith(TEMP_PLAYLIST_PREFIX));
}

export function resolveTempSoundCloudPlaylistId(id: string): string {
  return tempToRealPlaylistIds.get(id) ?? id;
}

export function hasTempSoundCloudPlaylistFailed(id: string): boolean {
  return failedTempPlaylistIds.has(id);
}

export function useResolvedTempSoundCloudPlaylistId(id: string): string {
  return useSyncExternalStore(
    subscribeTempPlaylistMap,
    () => tempToRealPlaylistIds.get(id) ?? id,
    () => id,
  );
}

export function useTempSoundCloudPlaylistFailed(id: string): boolean {
  return useSyncExternalStore(
    subscribeTempPlaylistMap,
    () => failedTempPlaylistIds.has(id),
    () => false,
  );
}

// ---------------------------------------------------------------------------
// Guard mutators
// ---------------------------------------------------------------------------

export function beginTrackLikeGuard(
  trackId: string,
  liked: boolean,
  meta: SoundCloudTrack | null,
  seq: number,
  countDelta: number,
  prevCount: number | null | undefined,
): void {
  trackLikeGuards.set(trackId, { value: { liked, meta }, seq, expiresAt: expiresAt(), confirmed: false });
  recordCountGuard(trackLikesCountGuards, trackId, seq, countDelta, prevCount);
}

export function confirmTrackLikeGuard(trackId: string, seq: number): void {
  const entry = trackLikeGuards.get(trackId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
  const c = trackLikesCountGuards.get(trackId);
  if (c && c.seq === seq) c.expiresAt = expiresAt();
}

export function releaseTrackLikeGuard(trackId: string, seq: number, revertCountDelta: number): boolean {
  const entry = trackLikeGuards.get(trackId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) trackLikeGuards.delete(trackId);
  releaseCountGuard(trackLikesCountGuards, trackId, seq, revertCountDelta);
  return isLatest;
}

export function beginTrackRepostGuard(
  trackId: string,
  reposted: boolean,
  meta: SoundCloudTrack | null,
  seq: number,
  countDelta: number,
  prevCount: number | null | undefined,
): void {
  trackRepostGuards.set(trackId, { value: { reposted, meta }, seq, expiresAt: expiresAt(), confirmed: false });
  recordCountGuard(trackRepostsCountGuards, trackId, seq, countDelta, prevCount);
}

export function confirmTrackRepostGuard(trackId: string, seq: number): void {
  const entry = trackRepostGuards.get(trackId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
  const c = trackRepostsCountGuards.get(trackId);
  if (c && c.seq === seq) c.expiresAt = expiresAt();
}

export function releaseTrackRepostGuard(trackId: string, seq: number, revertCountDelta: number): boolean {
  const entry = trackRepostGuards.get(trackId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) trackRepostGuards.delete(trackId);
  releaseCountGuard(trackRepostsCountGuards, trackId, seq, revertCountDelta);
  return isLatest;
}

export function beginPlaylistLikeGuard(
  playlistId: string,
  liked: boolean,
  meta: SoundCloudPlaylist | null,
  seq: number,
  countDelta: number,
  prevCount: number | null | undefined,
): void {
  playlistLikeGuards.set(playlistId, { value: { liked, meta }, seq, expiresAt: expiresAt(), confirmed: false });
  recordCountGuard(playlistLikesCountGuards, playlistId, seq, countDelta, prevCount);
}

export function confirmPlaylistLikeGuard(playlistId: string, seq: number): void {
  const entry = playlistLikeGuards.get(playlistId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
  const c = playlistLikesCountGuards.get(playlistId);
  if (c && c.seq === seq) c.expiresAt = expiresAt();
}

export function releasePlaylistLikeGuard(playlistId: string, seq: number, revertCountDelta: number): boolean {
  const entry = playlistLikeGuards.get(playlistId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) playlistLikeGuards.delete(playlistId);
  releaseCountGuard(playlistLikesCountGuards, playlistId, seq, revertCountDelta);
  return isLatest;
}

export function beginPlaylistRepostGuard(
  playlistId: string,
  reposted: boolean,
  meta: SoundCloudPlaylist | null,
  seq: number,
  countDelta: number,
  prevCount: number | null | undefined,
): void {
  playlistRepostGuards.set(playlistId, { value: { reposted, meta }, seq, expiresAt: expiresAt(), confirmed: false });
  recordCountGuard(playlistRepostsCountGuards, playlistId, seq, countDelta, prevCount);
}

export function confirmPlaylistRepostGuard(playlistId: string, seq: number): void {
  const entry = playlistRepostGuards.get(playlistId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
  const c = playlistRepostsCountGuards.get(playlistId);
  if (c && c.seq === seq) c.expiresAt = expiresAt();
}

export function releasePlaylistRepostGuard(playlistId: string, seq: number, revertCountDelta: number): boolean {
  const entry = playlistRepostGuards.get(playlistId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) playlistRepostGuards.delete(playlistId);
  releaseCountGuard(playlistRepostsCountGuards, playlistId, seq, revertCountDelta);
  return isLatest;
}

export function beginFollowGuard(
  userId: string,
  myId: string | null,
  following: boolean,
  meta: SoundCloudUser | null,
  seq: number,
  countDelta: number,
  prevTargetFollowers: number | null | undefined,
  prevMyFollowings: number | null | undefined,
): void {
  followGuards.set(userId, { value: { following, meta }, seq, expiresAt: expiresAt(), confirmed: false });
  recordCountGuard(userFollowersCountGuards, userId, seq, countDelta, prevTargetFollowers);
  if (myId) recordCountGuard(userFollowingsCountGuards, myId, seq, countDelta, prevMyFollowings);
}

export function confirmFollowGuard(userId: string, myId: string | null, seq: number): void {
  const entry = followGuards.get(userId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
  const f1 = userFollowersCountGuards.get(userId);
  if (f1 && f1.seq === seq) f1.expiresAt = expiresAt();
  if (myId) {
    const f2 = userFollowingsCountGuards.get(myId);
    if (f2 && f2.seq === seq) f2.expiresAt = expiresAt();
  }
}

export function releaseFollowGuard(
  userId: string,
  myId: string | null,
  seq: number,
  revertCountDelta: number,
): boolean {
  const entry = followGuards.get(userId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) followGuards.delete(userId);
  releaseCountGuard(userFollowersCountGuards, userId, seq, revertCountDelta);
  if (myId) releaseCountGuard(userFollowingsCountGuards, myId, seq, revertCountDelta);
  return isLatest;
}

export function registerPendingTempPlaylist(playlist: SoundCloudPlaylist): void {
  pendingTempPlaylists.set(playlist.id, playlist);
  failedTempPlaylistIds.delete(playlist.id);
}

export function reconcileTempPlaylist(tempId: string, created: SoundCloudPlaylist, seq: number): void {
  pendingTempPlaylists.delete(tempId);
  failedTempPlaylistIds.delete(tempId);
  tempToRealPlaylistIds.set(tempId, created.id);
  createdPlaylistGuards.set(created.id, {
    value: created,
    seq,
    expiresAt: expiresAt(),
    confirmed: true,
  });
  deletedPlaylistGuards.delete(created.id);
  emitTempPlaylistChange();
}

export function releasePendingTempPlaylist(tempId: string, failed = false): void {
  pendingTempPlaylists.delete(tempId);
  if (failed) failedTempPlaylistIds.add(tempId);
  emitTempPlaylistChange();
}

export function markDeletedPlaylistGuard(playlistId: string, seq = nextSoundCloudMutationSeq(), confirmed = true): void {
  if (!playlistId) return;
  createdPlaylistGuards.delete(playlistId);
  deletedPlaylistGuards.set(playlistId, { value: true, seq, expiresAt: expiresAt(), confirmed });
}

export function confirmDeletedPlaylistGuard(playlistId: string, seq: number): void {
  const entry = deletedPlaylistGuards.get(playlistId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  } else {
    deletedPlaylistGuards.set(playlistId, { value: true, seq, expiresAt: expiresAt(), confirmed: true });
  }
  createdPlaylistGuards.delete(playlistId);
}

export function releaseDeletedPlaylistGuard(playlistId: string, seq?: number): boolean {
  if (seq === undefined) {
    deletedPlaylistGuards.delete(playlistId);
    return true;
  }
  const entry = deletedPlaylistGuards.get(playlistId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) deletedPlaylistGuards.delete(playlistId);
  return isLatest;
}

export function beginPlaylistMetaGuard(
  playlistId: string,
  patch: PlaylistMetaGuardValue,
  seq: number,
): void {
  const prev = getActive(playlistMetaGuards, playlistId)?.value;
  playlistMetaGuards.set(playlistId, {
    value: {
      ...(prev ?? {}),
      ...patch,
    },
    seq,
    expiresAt: expiresAt(),
    confirmed: false,
  });
}

export function confirmPlaylistMetaGuard(playlistId: string, seq: number): void {
  const entry = playlistMetaGuards.get(playlistId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
}

export function releasePlaylistMetaGuard(playlistId: string, seq: number): boolean {
  const entry = playlistMetaGuards.get(playlistId);
  const isLatest = !entry || entry.seq === seq;
  if (entry && entry.seq === seq) playlistMetaGuards.delete(playlistId);
  return isLatest;
}

export function updatePlaylistTracksGuard(
  playlistId: string,
  seq: number,
  opts: {
    added?: Array<{ id: string; meta: SoundCloudTrack | null }>;
    removed?: string[];
    order?: string[];
    uncachedDelta?: number;
    artworkHint?: string | null;
    confirmed?: boolean;
  },
): void {
  const prev = getActive(playlistTracksGuards, playlistId)?.value;
  const added = new Map(prev?.added ?? []);
  const removed = new Set(prev?.removed ?? []);
  if (opts.added) {
    for (const item of opts.added) {
      removed.delete(item.id);
      added.set(item.id, item.meta ?? added.get(item.id) ?? null);
    }
  }
  if (opts.removed) {
    for (const id of opts.removed) {
      added.delete(id);
      removed.add(id);
    }
  }
  playlistTracksGuards.set(playlistId, {
    value: {
      added,
      removed,
      order: opts.order !== undefined ? opts.order : prev?.order,
      uncachedDelta: (prev?.uncachedDelta ?? 0) + (opts.uncachedDelta ?? 0),
      artworkHint: opts.artworkHint ?? prev?.artworkHint ?? null,
    },
    seq,
    expiresAt: expiresAt(),
    confirmed: opts.confirmed ?? false,
  });
}

export function confirmPlaylistTracksGuard(playlistId: string, seq: number): void {
  const entry = playlistTracksGuards.get(playlistId);
  if (entry && entry.seq === seq) {
    entry.confirmed = true;
    entry.expiresAt = expiresAt();
  }
}

export function releasePlaylistTracksGuard(
  playlistId: string,
  seq: number,
  rollback: { addedIds?: string[]; removedIds?: string[]; uncachedDeltaRevert?: number; clearOrder?: boolean },
): boolean {
  const entry = getActive(playlistTracksGuards, playlistId);
  if (!entry) return true;
  const isLatest = entry.seq === seq;
  const added = new Map(entry.value.added);
  const removed = new Set(entry.value.removed);
  for (const id of rollback.addedIds ?? []) added.delete(id);
  for (const id of rollback.removedIds ?? []) removed.delete(id);
  const uncachedDelta = entry.value.uncachedDelta + (rollback.uncachedDeltaRevert ?? 0);
  const order = rollback.clearOrder && isLatest ? undefined : entry.value.order;
  if (added.size === 0 && removed.size === 0 && order === undefined && uncachedDelta === 0) {
    playlistTracksGuards.delete(playlistId);
  } else {
    playlistTracksGuards.set(playlistId, {
      ...entry,
      value: { ...entry.value, added, removed, order, uncachedDelta },
    });
  }
  return isLatest;
}

export function isTrackGuardedInPlaylist(playlistId: string, trackId: string): boolean | null {
  const entry = getActive(playlistTracksGuards, playlistId);
  if (!entry) return null;
  if (entry.value.removed.has(trackId)) return false;
  if (entry.value.added.has(trackId)) return true;
  return null;
}

export function getPlaylistTracksGuard(playlistId: string): PlaylistTracksGuardValue | null {
  return getActive(playlistTracksGuards, playlistId)?.value ?? null;
}

export function isLatestTrackLikeSeq(trackId: string, seq: number): boolean {
  const entry = getActive(trackLikeGuards, trackId);
  return !entry || entry.seq === seq;
}

export function isLatestTrackRepostSeq(trackId: string, seq: number): boolean {
  const entry = getActive(trackRepostGuards, trackId);
  return !entry || entry.seq === seq;
}

export function isLatestPlaylistLikeSeq(playlistId: string, seq: number): boolean {
  const entry = getActive(playlistLikeGuards, playlistId);
  return !entry || entry.seq === seq;
}

export function isLatestPlaylistRepostSeq(playlistId: string, seq: number): boolean {
  const entry = getActive(playlistRepostGuards, playlistId);
  return !entry || entry.seq === seq;
}

export function isLatestFollowSeq(userId: string, seq: number): boolean {
  const entry = getActive(followGuards, userId);
  return !entry || entry.seq === seq;
}

export function isLatestPlaylistMetaSeq(playlistId: string, seq: number): boolean {
  const entry = getActive(playlistMetaGuards, playlistId);
  return !entry || entry.seq === seq;
}

export function isLatestPlaylistTracksSeq(playlistId: string, seq: number): boolean {
  const entry = getActive(playlistTracksGuards, playlistId);
  return !entry || entry.seq === seq;
}

export function isPlaylistDeletedByGuard(playlistId: string): boolean {
  return Boolean(getActive(deletedPlaylistGuards, playlistId));
}

export function clearSoundCloudMutationGuards(): void {
  trackLikeGuards.clear();
  trackRepostGuards.clear();
  playlistLikeGuards.clear();
  playlistRepostGuards.clear();
  followGuards.clear();
  trackLikesCountGuards.clear();
  trackRepostsCountGuards.clear();
  playlistLikesCountGuards.clear();
  playlistRepostsCountGuards.clear();
  userFollowersCountGuards.clear();
  userFollowingsCountGuards.clear();
  deletedPlaylistGuards.clear();
  createdPlaylistGuards.clear();
  pendingTempPlaylists.clear();
  tempToRealPlaylistIds.clear();
  failedTempPlaylistIds.clear();
  playlistMetaGuards.clear();
  playlistTracksGuards.clear();
  emitTempPlaylistChange();
}

// ---------------------------------------------------------------------------
// Stream activity helpers (shared between optimistic onMutate & refetch guard)
// ---------------------------------------------------------------------------

function rawActorsOf(act: SoundCloudStreamActivity | undefined): SoundCloudStreamReposter[] {
  if (!act) return [];
  if (act.byActors && act.byActors.length > 0) {
    return act.byActors
      .filter((a) => Boolean(a?.name?.trim()))
      .map((a) => ({ id: a.id?.trim() || null, name: a.name.trim() }));
  }
  if (act.byList && act.byList.length > 0) {
    return act.byList
      .filter(Boolean)
      .map((name, idx) => ({ id: idx === 0 ? act.byId?.trim() || null : null, name: name.trim() }));
  }
  if (act.kind === 'repost' && act.by?.trim()) {
    return [{ id: act.byId?.trim() || null, name: act.by.trim() }];
  }
  return [];
}

function isSameActor(actor: SoundCloudStreamReposter, myId: string | null, myName: string | null): boolean {
  const id = myId?.trim() || '';
  const name = myName?.trim().toLowerCase() || '';
  if (id && actor.id) return actor.id === id;
  if (name) return actor.name.toLowerCase() === name;
  return false;
}

export function applySelfRepostToStreamItem<T extends { id: string; repostsCount?: number | null }>(
  items: T[],
  activityMap: Record<string, SoundCloudStreamActivity> | undefined,
  itemId: string,
  reposted: boolean,
  itemMeta: T | null,
  myUser: { id: string | null; name: string | null },
  isFirstPage: boolean,
  countDelta = 0,
): { items: T[]; activity: Record<string, SoundCloudStreamActivity> | undefined; changed: boolean } {
  const myId = myUser.id?.trim() || null;
  const myName = myUser.name?.trim() || 'You';
  const prevAct = activityMap?.[itemId];
  const existsIdx = items.findIndex((x) => x.id === itemId);

  if (reposted) {
    const nextActivity: Record<string, SoundCloudStreamActivity> = { ...(activityMap ?? {}) };
    if (existsIdx >= 0) {
      const existingActors = rawActorsOf(prevAct);
      const hasSelf = existingActors.some((a) => isSameActor(a, myId, myName));
      const mergedActors = hasSelf ? existingActors : [{ id: myId, name: myName }, ...existingActors];
      const nextAct: SoundCloudStreamActivity = prevAct
        ? {
            ...prevAct,
            byActors: mergedActors,
            byList: mergedActors.map((a) => a.name),
          }
        : {
            kind: 'repost',
            by: myName,
            byId: myId,
            byActors: mergedActors,
            byList: mergedActors.map((a) => a.name),
            at: new Date().toISOString(),
          };
      nextActivity[itemId] = nextAct;
      const nextItems = items.map((x, idx) =>
        idx === existsIdx && countDelta !== 0 && x.repostsCount != null
          ? { ...x, repostsCount: Math.max(0, x.repostsCount + countDelta) }
          : x,
      );
      return { items: nextItems, activity: nextActivity, changed: true };
    }
    if (isFirstPage && itemMeta) {
      const patchedMeta =
        countDelta !== 0 && itemMeta.repostsCount != null
          ? { ...itemMeta, repostsCount: Math.max(0, itemMeta.repostsCount + countDelta) }
          : itemMeta;
      nextActivity[itemId] = {
        kind: 'repost',
        by: myName,
        byId: myId,
        byActors: [{ id: myId, name: myName }],
        byList: [myName],
        at: new Date().toISOString(),
      };
      return { items: prependUnique(items, patchedMeta), activity: nextActivity, changed: true };
    }
    return { items, activity: activityMap, changed: false };
  }

  // Unrepost
  if (existsIdx < 0 && !prevAct) {
    return { items, activity: activityMap, changed: false };
  }
  const existingActors = rawActorsOf(prevAct);
  const remainingActors = existingActors.filter((a) => !isSameActor(a, myId, myName));
  const isSelfOnlyRepost = Boolean(prevAct && prevAct.kind === 'repost' && remainingActors.length === 0);

  if (isSelfOnlyRepost) {
    const nextActivity: Record<string, SoundCloudStreamActivity> = { ...(activityMap ?? {}) };
    delete nextActivity[itemId];
    return { items: removeById(items, itemId), activity: nextActivity, changed: true };
  }

  const nextActivity: Record<string, SoundCloudStreamActivity> | undefined =
    prevAct && remainingActors.length !== existingActors.length
      ? {
          ...(activityMap ?? {}),
          [itemId]: {
            ...prevAct,
            by: remainingActors[0]?.name ?? (prevAct.kind === 'upload' ? prevAct.by : null),
            byId: remainingActors[0]?.id ?? (prevAct.kind === 'upload' ? prevAct.byId : null),
            byActors: remainingActors,
            byList: remainingActors.map((a) => a.name),
          },
        }
      : activityMap;

  const nextItems =
    existsIdx >= 0 && countDelta !== 0
      ? items.map((x, idx) =>
          idx === existsIdx && x.repostsCount != null
            ? { ...x, repostsCount: Math.max(0, x.repostsCount + countDelta) }
            : x,
        )
      : items;

  const changed = nextActivity !== activityMap || nextItems !== items;
  return { items: nextItems, activity: nextActivity, changed };
}

// ---------------------------------------------------------------------------
// Refetch reconciliation functions
// ---------------------------------------------------------------------------

export function filterDeletedSoundCloudPlaylists(list: SoundCloudPlaylist[]): SoundCloudPlaylist[] {
  pruneMap(deletedPlaylistGuards);
  if (deletedPlaylistGuards.size === 0) return list;
  return list.filter((pl) => !deletedPlaylistGuards.has(pl.id));
}

export function applyTrackGuards(track: SoundCloudTrack): SoundCloudTrack {
  const likesCount = applyCountGuard(trackLikesCountGuards, track.id, track.likesCount);
  const repostsCount = applyCountGuard(trackRepostsCountGuards, track.id, track.repostsCount);
  if (likesCount === track.likesCount && repostsCount === track.repostsCount) return track;
  return { ...track, likesCount, repostsCount };
}

export function applyPlaylistSummaryGuards(playlist: SoundCloudPlaylist): SoundCloudPlaylist {
  let next = playlist;
  const likesCount = applyCountGuard(playlistLikesCountGuards, playlist.id, next.likesCount);
  const repostsCount = applyCountGuard(playlistRepostsCountGuards, playlist.id, next.repostsCount);
  if (likesCount !== next.likesCount || repostsCount !== next.repostsCount) {
    next = { ...next, likesCount, repostsCount };
  }
  const meta = getActive(playlistMetaGuards, playlist.id)?.value;
  if (meta) {
    next = {
      ...next,
      ...(meta.title !== undefined ? { title: meta.title } : {}),
      ...(meta.description !== undefined ? { description: meta.description } : {}),
      ...(meta.sharing !== undefined ? { sharing: meta.sharing } : {}),
    };
  }
  const tracksGuard = getActive(playlistTracksGuards, playlist.id)?.value;
  if (tracksGuard) {
    if (next.tracks) {
      let tracks = next.tracks.filter((t) => !tracksGuard.removed.has(t.id));
      for (const [tid, tmeta] of tracksGuard.added) {
        if (!tracks.some((t) => t.id === tid) && tmeta) tracks = [...tracks, tmeta];
      }
      if (tracksGuard.order) {
        const byId = new Map(tracks.map((t) => [t.id, t]));
        const ordered = tracksGuard.order.map((id) => byId.get(id)).filter((t): t is SoundCloudTrack => Boolean(t));
        const seen = new Set(ordered.map((t) => t.id));
        tracks = [...ordered, ...tracks.filter((t) => !seen.has(t.id))];
      }
      const artworkUrl = tracks.find((t) => t.artworkUrl)?.artworkUrl ?? tracksGuard.artworkHint ?? next.artworkUrl;
      next = {
        ...next,
        tracks: tracks.map(applyTrackGuards),
        trackCount: tracks.length,
        artworkUrl,
      };
    } else if (tracksGuard.uncachedDelta !== 0 || tracksGuard.artworkHint) {
      next = {
        ...next,
        trackCount: Math.max(0, next.trackCount + tracksGuard.uncachedDelta),
        artworkUrl: next.artworkUrl ?? tracksGuard.artworkHint ?? null,
      };
    }
  } else if (next.tracks) {
    next = { ...next, tracks: next.tracks.map(applyTrackGuards) };
  }
  return next;
}

export function applyLibraryStateGuards(state: SoundCloudLibraryState): SoundCloudLibraryState {
  pruneMap(trackLikeGuards);
  pruneMap(trackRepostGuards);
  pruneMap(playlistLikeGuards);
  pruneMap(playlistRepostGuards);
  pruneMap(followGuards);
  pruneMap(deletedPlaylistGuards);
  pruneMap(createdPlaylistGuards);

  let likedTrackIds = state.likedTrackIds;
  for (const [id, entry] of trackLikeGuards) likedTrackIds = toggleId(likedTrackIds, id, entry.value.liked);

  let repostedTrackIds = state.repostedTrackIds;
  for (const [id, entry] of trackRepostGuards) repostedTrackIds = toggleId(repostedTrackIds, id, entry.value.reposted);

  let likedPlaylistIds = state.likedPlaylistIds;
  for (const [id, entry] of playlistLikeGuards) likedPlaylistIds = toggleId(likedPlaylistIds, id, entry.value.liked);

  let repostedPlaylistIds = state.repostedPlaylistIds;
  for (const [id, entry] of playlistRepostGuards) {
    repostedPlaylistIds = toggleId(repostedPlaylistIds, id, entry.value.reposted);
  }

  let followingIds = state.followingIds;
  for (const [id, entry] of followGuards) followingIds = toggleId(followingIds, id, entry.value.following);

  let ownedPlaylistIds = state.ownedPlaylistIds;
  for (const [id] of createdPlaylistGuards) ownedPlaylistIds = toggleId(ownedPlaylistIds, id, true);
  for (const [id] of pendingTempPlaylists) ownedPlaylistIds = toggleId(ownedPlaylistIds, id, true);
  for (const [id] of deletedPlaylistGuards) {
    ownedPlaylistIds = toggleId(ownedPlaylistIds, id, false);
    likedPlaylistIds = toggleId(likedPlaylistIds, id, false);
    repostedPlaylistIds = toggleId(repostedPlaylistIds, id, false);
  }

  if (
    likedTrackIds === state.likedTrackIds &&
    repostedTrackIds === state.repostedTrackIds &&
    likedPlaylistIds === state.likedPlaylistIds &&
    repostedPlaylistIds === state.repostedPlaylistIds &&
    followingIds === state.followingIds &&
    ownedPlaylistIds === state.ownedPlaylistIds
  ) {
    return state;
  }

  return {
    ...state,
    likedTrackIds,
    repostedTrackIds,
    likedPlaylistIds,
    repostedPlaylistIds,
    followingIds,
    ownedPlaylistIds,
  };
}

export function applyPlaylistsGuards(
  list: SoundCloudPlaylist[],
  ownedHint: Set<string> = new Set(),
): SoundCloudPlaylist[] {
  pruneMap(deletedPlaylistGuards);
  pruneMap(createdPlaylistGuards);
  pruneMap(playlistLikeGuards);

  let out = list.filter((pl) => !deletedPlaylistGuards.has(pl.id));

  for (const [id, entry] of playlistLikeGuards) {
    if (entry.value.liked) {
      if (!out.some((p) => p.id === id) && entry.value.meta) {
        out = upsertPlaylistAfterLikes(out, entry.value.meta);
      }
    } else if (!ownedHint.has(id) && !createdPlaylistGuards.has(id)) {
      out = removeById(out, id);
    }
  }

  for (const [, entry] of createdPlaylistGuards) {
    if (!out.some((p) => p.id === entry.value.id)) {
      out = upsertPlaylistAfterLikes(out, entry.value);
    }
  }

  for (const [, pl] of pendingTempPlaylists) {
    if (!out.some((p) => p.id === pl.id)) {
      out = upsertPlaylistAfterLikes(out, pl);
    }
  }

  return out.map(applyPlaylistSummaryGuards);
}

export function applyPlaylistDetailGuards(pl: SoundCloudPlaylist, isFirstLikesPage = true): SoundCloudPlaylist {
  if (pl.id === 'likes') {
    pruneMap(trackLikeGuards);
    let tracks = (pl.tracks ?? []).map(applyTrackGuards);
    let delta = 0;
    for (const [id, entry] of trackLikeGuards) {
      const existed = tracks.some((t) => t.id === id);
      if (entry.value.liked) {
        if (isFirstLikesPage && entry.value.meta) {
          if (!existed) delta += 1;
          tracks = prependUnique(tracks, applyTrackGuards(entry.value.meta));
        }
      } else if (existed) {
        tracks = removeById(tracks, id);
        delta -= 1;
      }
    }
    return {
      ...pl,
      tracks,
      trackCount: Math.max(0, (pl.trackCount ?? tracks.length) + delta),
      artworkUrl: isFirstLikesPage ? (tracks.find((t) => t.artworkUrl)?.artworkUrl ?? pl.artworkUrl) : pl.artworkUrl,
    };
  }
  return applyPlaylistSummaryGuards(pl);
}

export function applyRepostsGuards(
  res: SoundCloudStreamFeedResult,
  isFirstPage: boolean,
): SoundCloudStreamFeedResult {
  pruneMap(deletedPlaylistGuards);
  pruneMap(trackRepostGuards);
  pruneMap(playlistRepostGuards);

  let tracks = res.tracks.map(applyTrackGuards);
  let playlists = res.playlists.filter((p) => !deletedPlaylistGuards.has(p.id)).map(applyPlaylistSummaryGuards);

  for (const [id, entry] of trackRepostGuards) {
    if (entry.value.reposted) {
      if (isFirstPage && entry.value.meta && !tracks.some((t) => t.id === id)) {
        tracks = prependUnique(tracks, applyTrackGuards(entry.value.meta));
      }
    } else {
      tracks = removeById(tracks, id);
    }
  }

  for (const [id, entry] of playlistRepostGuards) {
    if (entry.value.reposted) {
      if (isFirstPage && entry.value.meta && !playlists.some((p) => p.id === id)) {
        playlists = prependUnique(playlists, applyPlaylistSummaryGuards(entry.value.meta));
      }
    } else {
      playlists = removeById(playlists, id);
    }
  }

  return { ...res, tracks, playlists };
}

export function applyStreamFeedGuards(
  res: SoundCloudStreamFeedResult,
  isFirstPage: boolean,
  myUser: { id: string | null; name: string | null },
): SoundCloudStreamFeedResult {
  pruneMap(deletedPlaylistGuards);
  pruneMap(trackRepostGuards);
  pruneMap(playlistRepostGuards);

  let tracks = res.tracks.map(applyTrackGuards);
  let playlists = res.playlists.filter((p) => !deletedPlaylistGuards.has(p.id)).map(applyPlaylistSummaryGuards);
  let trackActivity = res.trackActivity;
  let playlistActivity = res.playlistActivity;

  for (const [id, entry] of trackRepostGuards) {
    const applied = applySelfRepostToStreamItem(
      tracks,
      trackActivity,
      id,
      entry.value.reposted,
      entry.value.meta ? applyTrackGuards(entry.value.meta) : null,
      myUser,
      isFirstPage,
      0,
    );
    tracks = applied.items;
    trackActivity = applied.activity;
  }

  for (const [id, entry] of playlistRepostGuards) {
    const applied = applySelfRepostToStreamItem(
      playlists,
      playlistActivity,
      id,
      entry.value.reposted,
      entry.value.meta ? applyPlaylistSummaryGuards(entry.value.meta) : null,
      myUser,
      isFirstPage,
      0,
    );
    playlists = applied.items;
    playlistActivity = applied.activity;
  }

  return { ...res, tracks, playlists, trackActivity, playlistActivity };
}

export function applyUserProfileGuards<
  T extends {
    user: SoundCloudUser;
    tracks: SoundCloudTrack[];
    topTracks?: SoundCloudTrack[];
    playlists: SoundCloudPlaylist[];
    likes: SoundCloudTrack[];
    likedPlaylists: SoundCloudPlaylist[];
    reposts: SoundCloudTrack[];
    repostedPlaylists: SoundCloudPlaylist[];
  },
>(profile: T, myId: string | null): T {
  pruneMap(deletedPlaylistGuards);
  pruneMap(createdPlaylistGuards);
  pruneMap(trackLikeGuards);
  pruneMap(trackRepostGuards);
  pruneMap(playlistLikeGuards);
  pruneMap(playlistRepostGuards);

  const isMe = Boolean(myId && profile.user.id === myId);
  let user = profile.user;
  const followersCount = applyCountGuard(userFollowersCountGuards, user.id, user.followersCount) ?? null;
  const followingsCount = isMe ? applyCountGuard(userFollowingsCountGuards, user.id, user.followingsCount) : user.followingsCount;
  if (followersCount !== user.followersCount || followingsCount !== user.followingsCount) {
    user = { ...user, followersCount, followingsCount };
  }

  const tracks = profile.tracks.map(applyTrackGuards);
  const topTracks = profile.topTracks?.map(applyTrackGuards);
  let playlists = profile.playlists.filter((p) => !deletedPlaylistGuards.has(p.id)).map(applyPlaylistSummaryGuards);
  let likes = profile.likes.map(applyTrackGuards);
  let likedPlaylists = profile.likedPlaylists.filter((p) => !deletedPlaylistGuards.has(p.id)).map(applyPlaylistSummaryGuards);
  let reposts = profile.reposts.map(applyTrackGuards);
  let repostedPlaylists = profile.repostedPlaylists.filter((p) => !deletedPlaylistGuards.has(p.id)).map(applyPlaylistSummaryGuards);

  if (isMe) {
    let likesCountDelta = 0;
    for (const [id, entry] of trackLikeGuards) {
      const existed = likes.some((t) => t.id === id);
      if (entry.value.liked) {
        if (!existed) likesCountDelta += 1;
        if (entry.value.meta) likes = prependUnique(likes, applyTrackGuards(entry.value.meta));
      } else if (existed) {
        likes = removeById(likes, id);
        likesCountDelta -= 1;
      }
    }
    if (likesCountDelta !== 0 && user.likesCount != null) {
      user = { ...user, likesCount: Math.max(0, user.likesCount + likesCountDelta) };
    }

    for (const [id, entry] of trackRepostGuards) {
      if (entry.value.reposted) {
        if (entry.value.meta && !reposts.some((t) => t.id === id)) {
          reposts = prependUnique(reposts, applyTrackGuards(entry.value.meta));
        }
      } else {
        reposts = removeById(reposts, id);
      }
    }

    for (const [id, entry] of playlistLikeGuards) {
      if (entry.value.liked) {
        if (entry.value.meta && !likedPlaylists.some((p) => p.id === id)) {
          likedPlaylists = prependUnique(likedPlaylists, applyPlaylistSummaryGuards(entry.value.meta));
        }
      } else {
        likedPlaylists = removeById(likedPlaylists, id);
      }
    }

    for (const [id, entry] of playlistRepostGuards) {
      if (entry.value.reposted) {
        if (entry.value.meta && !repostedPlaylists.some((p) => p.id === id)) {
          repostedPlaylists = prependUnique(repostedPlaylists, applyPlaylistSummaryGuards(entry.value.meta));
        }
      } else {
        repostedPlaylists = removeById(repostedPlaylists, id);
      }
    }

    for (const [, entry] of createdPlaylistGuards) {
      if (!playlists.some((p) => p.id === entry.value.id)) {
        playlists = prependUnique(playlists, applyPlaylistSummaryGuards(entry.value));
      }
    }
    for (const [, pl] of pendingTempPlaylists) {
      if (!playlists.some((p) => p.id === pl.id)) {
        playlists = prependUnique(playlists, pl);
      }
    }
  }

  return {
    ...profile,
    user,
    tracks,
    ...(topTracks !== undefined ? { topTracks } : {}),
    playlists,
    likes,
    likedPlaylists,
    reposts,
    repostedPlaylists,
  };
}
