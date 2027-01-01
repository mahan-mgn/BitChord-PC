import type { SoundCloudStreamReposter } from '@bitchord/shared/bridge';
import { AlertCircle, RefreshCw, Repeat2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { SkeletonBlock } from '@/components/Skeleton';
import {
  classifySoundCloudStreamItem,
  collectSoundCloudStream,
  formatSoundCloudReposters,
  STREAM_NEW_WINDOW_MS,
} from '@/data/soundcloud/api';
import { sizedArtwork, soundCloudArtworkFallback } from '@/lib/artwork';

export type SoundCloudStreamFilter = 'all' | 'uploads' | 'reposts';

export function parseStreamFilter(value: string | null): SoundCloudStreamFilter {
  if (value === 'uploads' || value === 'reposts') return value;
  return 'all';
}

export function formatStreamAge(ms: number, nowMs = Date.now()): string | null {
  if (!ms) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(months / 12)}y`;
}

export function formatStreamAbsoluteDate(ms: number): string | undefined {
  if (!ms) return undefined;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d.toLocaleString();
}

export function formatStreamDateTooltip(
  releaseMs: number,
  activityMs: number,
  kind: 'upload' | 'repost',
): string | undefined {
  const rel = formatStreamAbsoluteDate(releaseMs);
  if (kind !== 'repost') return rel ? `Released ${rel}` : undefined;
  const rep = formatStreamAbsoluteDate(activityMs);
  if (rel && rep && Math.abs(activityMs - releaseMs) >= 60_000) {
    return `Reposted ${rep} · Released ${rel}`;
  }
  return rep ? `Reposted ${rep}` : rel ? `Released ${rel}` : undefined;
}

/**
 * Returns the original release age when a repost happened meaningfully after the
 * track/playlist release, so users see both dates while sorting reposts by repost time.
 */
export function formatStreamReleaseAgeDiff(
  releaseMs: number,
  activityMs: number,
  nowMs = Date.now(),
): string | null {
  if (!activityMs || !releaseMs) return null;
  if (Math.abs(activityMs - releaseMs) < 60 * 60_000) return null;
  const relAge = formatStreamAge(releaseMs, nowMs);
  const actAge = formatStreamAge(activityMs, nowMs);
  if (!relAge || relAge === actAge) return null;
  return relAge;
}

/**
 * Returns the repost event age when a repost happened meaningfully after the
 * track/playlist release, so users can see both dates when release-sorted.
 */
export function formatStreamRepostAgeDiff(
  releaseMs: number,
  activityMs: number,
  nowMs = Date.now(),
): string | null {
  if (!activityMs || !releaseMs) return null;
  if (Math.abs(activityMs - releaseMs) < 60 * 60_000) return null;
  const relAge = formatStreamAge(releaseMs, nowMs);
  const actAge = formatStreamAge(activityMs, nowMs);
  if (!actAge || actAge === relAge) return null;
  return actAge;
}

export function streamTrackBadge(kind: 'upload' | 'repost', activityMs: number, nowMs = Date.now()): 'NEW TRACK' | 'UPLOAD' | 'REPOSTED' {
  if (kind === 'repost') return 'REPOSTED';
  if (activityMs > 0 && nowMs - activityMs <= STREAM_NEW_WINDOW_MS) return 'NEW TRACK';
  return 'UPLOAD';
}

export function streamPlaylistBadge(isAlbum: boolean, kind: 'upload' | 'repost', activityMs: number, nowMs = Date.now()): string {
  const noun = isAlbum ? 'ALBUM' : 'SET';
  if (kind === 'repost') return `REPOSTED ${noun}`;
  if (activityMs > 0 && nowMs - activityMs <= STREAM_NEW_WINDOW_MS) return `NEW ${noun}`;
  return noun;
}

export interface ScanLoadMoreStreamOptions {
  filter: SoundCloudStreamFilter;
  hasNextPage: boolean;
  pages: import('@bitchord/shared/bridge').SoundCloudStreamFeedResult[];
  hidePreviews: boolean;
  myUserId: string | null;
  myUserName: string | null;
  /** Complete (non-truncated) set of followed artist IDs for deterministic intrinsic classification. */
  followedUserIds?: Iterable<string> | null;
  maxScanPages?: number;
  fetchNextPage: () => Promise<{
    data?: { pages: import('@bitchord/shared/bridge').SoundCloudStreamFeedResult[] };
    hasNextPage?: boolean;
    isFetchNextPageError?: boolean;
    error?: unknown;
  }>;
  onProgress?: (done: number, max: number) => void;
}

export interface ScanLoadMoreStreamResult {
  foundNew: boolean;
  pagesScanned: number;
  hasNextPage: boolean;
  error: string | null;
}

/**
 * Shared Load More scanner for Library Stream and Home Following:
 * - Auto-advances past pages that yield 0 new qualifying items (including self-repost-only pages).
 * - When `followedUserIds` is known, classification is intrinsic from depth 0 so only newly
 *   added items in the active filter count as progress; otherwise falls back to detecting items
 *   whose merged category entered the active filter.
 * - Stops cleanly when the cursor ends or stops advancing, preventing dead buttons / no-op clicks.
 */
export async function scanLoadMoreStream(opts: ScanLoadMoreStreamOptions): Promise<ScanLoadMoreStreamResult> {
  const maxPages = opts.maxScanPages ?? 6;
  const userOpts = {
    currentUserId: opts.myUserId,
    currentUserName: opts.myUserName,
    followedUserIds: opts.followedUserIds,
  };
  const hasDeterministicFollows = opts.followedUserIds != null;
  const snapshotCategoryMap = (pages: import('@bitchord/shared/bridge').SoundCloudStreamFeedResult[]) => {
    const collected = collectSoundCloudStream(pages, opts.hidePreviews, userOpts);
    const map = new Map<string, string>();
    for (const t of collected.tracks) {
      map.set(`t:${t.id}`, classifySoundCloudStreamItem(collected.trackActivity[t.id], opts.myUserName, opts.myUserId));
    }
    for (const pl of collected.playlists) {
      map.set(`p:${pl.id}`, classifySoundCloudStreamItem(collected.playlistActivity[pl.id], opts.myUserName, opts.myUserId));
    }
    return map;
  };

  const before = snapshotCategoryMap(opts.pages);
  let prevPageCount = opts.pages.length;
  let pagesScanned = 0;
  let canContinue = opts.hasNextPage;

  while (pagesScanned < maxPages && canContinue) {
    const res = await opts.fetchNextPage();
    pagesScanned += 1;
    opts.onProgress?.(pagesScanned, maxPages);
    if (res.isFetchNextPageError || !res.data) {
      return {
        foundNew: false,
        pagesScanned,
        hasNextPage: canContinue,
        error: res.error instanceof Error ? res.error.message : 'Couldn’t load more from Stream.',
      };
    }
    const nextPages = res.data.pages;
    canContinue = Boolean(res.hasNextPage);
    if (nextPages.length <= prevPageCount) {
      return { foundNew: false, pagesScanned, hasNextPage: false, error: null };
    }
    prevPageCount = nextPages.length;

    const after = snapshotCategoryMap(nextPages);
    const expectedCategory = opts.filter === 'uploads' ? 'upload' : opts.filter === 'reposts' ? 'repost' : null;
    for (const [key, cat] of after) {
      if (cat === 'self-repost') continue;
      if (expectedCategory === null) {
        if (!before.has(key)) return { foundNew: true, pagesScanned, hasNextPage: canContinue, error: null };
      } else if (hasDeterministicFollows) {
        if (cat === expectedCategory && !before.has(key)) {
          return { foundNew: true, pagesScanned, hasNextPage: canContinue, error: null };
        }
      } else if (cat === expectedCategory && before.get(key) !== expectedCategory) {
        return { foundNew: true, pagesScanned, hasNextPage: canContinue, error: null };
      }
    }
  }

  return { foundNew: false, pagesScanned, hasNextPage: canContinue, error: null };
}

/**
 * Resilient SoundCloud `<img>` with `sizedArtwork` → `-large` CDN fallback → raw `src` →
 * React fallback node, preventing black cards and empty avatars when `t500x500` fails.
 */
export function SafeSoundCloudImage({
  src,
  displayWidth,
  eager = false,
  className = '',
  fallback,
}: {
  src: string | null | undefined;
  displayWidth: number;
  eager?: boolean;
  className?: string;
  fallback: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setAttempt(0);
  }, [src]);

  const sized = src ? sizedArtwork(src, displayWidth) : null;
  const scFallback = sized ? soundCloudArtworkFallback(sized) : null;
  const candidates = [sized, scFallback, src].filter((u, idx, arr): u is string => Boolean(u) && arr.indexOf(u) === idx);
  const url = candidates[attempt] ?? null;
  const isDefaultAvatar = Boolean(url && /sndcdn\.com\/images\/default_avatar/i.test(url));

  if (!url) return <>{fallback}</>;

  return (
    <img
      key={`${url}#${attempt}`}
      src={url}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      className={`${className}${isDefaultAvatar ? ' [[data-theme=dark]_&]:invert [[data-theme=dark]_&]:opacity-55' : ''}`}
      onError={() => setAttempt((prev) => prev + 1)}
    />
  );
}

/** Linked reposter attribution line supporting artist IDs, RTL names, and `Also reposted` semantics. */
export function ReposterAttribution({
  actors,
  prefix = 'Reposted',
  className = '',
}: {
  actors: SoundCloudStreamReposter[];
  prefix?: 'Reposted' | 'Also reposted';
  className?: string;
}) {
  if (actors.length === 0) return null;
  const fullLabel = formatSoundCloudReposters(
    actors.map((a) => a.name),
    prefix,
  );
  return (
    <span
      dir="auto"
      title={fullLabel}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 ${className}`}
    >
      <Repeat2 size={11} strokeWidth={2.3} className="shrink-0" aria-hidden="true" />
      <span className="truncate">
        {prefix} by{' '}
        {actors.map((actor, i) => {
          const sep =
            i === 0 ? null : i === actors.length - 1 ? ' and ' : ', ';
          return (
            <span key={`${actor.id ?? actor.name}-${i}`}>
              {sep}
              {actor.id ? (
                <PrefetchLink
                  to={`/soundcloud/artist/${encodeURIComponent(actor.id)}`}
                  onClick={(e) => e.stopPropagation()}
                  className="hover:underline"
                >
                  {actor.name}
                </PrefetchLink>
              ) : (
                actor.name
              )}
            </span>
          );
        })}
      </span>
    </span>
  );
}

export function StreamFilterNav({
  filter,
  counts,
  hasNextPage,
  disabled = false,
  ariaLabel,
  onSelect,
}: {
  filter: SoundCloudStreamFilter;
  counts: { all: number; uploads: number; reposts: number };
  hasNextPage: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onSelect: (next: SoundCloudStreamFilter) => void;
}) {
  const hasSelfOnly = counts.uploads + counts.reposts < counts.all;
  const items: { id: SoundCloudStreamFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'uploads', label: 'Uploads', count: counts.uploads },
    { id: 'reposts', label: 'Reposts', count: counts.reposts },
  ];
  const tooltip = hasNextPage
    ? hasSelfOnly
      ? 'Loaded items so far (excludes your own reposts from Reposts tab)'
      : 'Loaded items so far — load more to see older activity'
    : hasSelfOnly
      ? 'Your own reposts appear under All'
      : 'Disjoint activity categories: Uploads and Reposts';

  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label={ariaLabel}>
      {items.map((item) => {
        const active = filter === item.id;
        return (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onSelect(item.id)}
            className={
              active
                ? 'inline-flex items-center gap-1.5 rounded-pill bg-pill-bg px-3.5 py-1.5 type-callout-emphasized text-pill transition-opacity disabled:opacity-60'
                : 'inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3.5 py-1.5 type-callout text-secondary transition-colors hover:bg-quaternary hover:text-primary disabled:opacity-50'
            }
          >
            <span>{item.label}</span>
            <span className={active ? 'opacity-80 tabular-nums' : 'text-tertiary tabular-nums'} title={tooltip}>
              {item.count}
              {hasNextPage ? '+' : ''}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

export function StreamInlineAlert({
  message,
  onRetry,
  retrying = false,
}: {
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 type-callout text-primary"
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        <AlertCircle size={15} className="shrink-0 text-amber-400" aria-hidden="true" />
        <span className="min-w-0">{message}</span>
      </span>
      {onRetry && (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-pill bg-quinary px-3 py-1 type-caption-1 font-semibold text-primary hover:bg-quaternary disabled:opacity-50"
        >
          <RefreshCw size={12} className={retrying ? 'animate-spin' : undefined} />
          <span>{retrying ? 'Retrying…' : 'Retry'}</span>
        </button>
      )}
    </div>
  );
}

/** Matching hero-card grid skeleton for Home's `Following` chip (avoids shelf-to-grid layout shift). */
export function FollowingGridSkeleton() {
  return (
    <div className="mx-(--body-gutter) mt-4" role="status" aria-label="Loading latest tracks from artists you follow">
      <span className="sr-only">Loading latest tracks from artists you follow…</span>
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="h-7 w-64 rounded-md bg-quinary animate-pulse" />
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-full bg-quinary animate-pulse" />
          <div className="h-9 w-24 rounded-pill bg-quinary animate-pulse" />
        </div>
      </div>
      <div className="mb-5 flex gap-2">
        <div className="h-8 w-20 rounded-pill bg-quinary animate-pulse" />
        <div className="h-8 w-24 rounded-pill bg-quinary animate-pulse" />
        <div className="h-8 w-24 rounded-pill bg-quinary animate-pulse" />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:gap-5 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <SkeletonBlock key={i} aspectRatio="4 / 5" radius="16px" />
        ))}
      </div>
    </div>
  );
}
