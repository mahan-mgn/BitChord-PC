import type { SoundCloudStreamReposter } from '@bitchord/shared/bridge';
import { AlertCircle, RefreshCw, Repeat2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { SkeletonBlock } from '@/components/Skeleton';
import { formatSoundCloudReposters, STREAM_NEW_WINDOW_MS } from '@/data/soundcloud/api';
import { sizedArtwork, soundCloudArtworkFallback } from '@/lib/artwork';

export type SoundCloudStreamFilter = 'all' | 'uploads' | 'reposts';

export function parseStreamFilter(value: string | null): SoundCloudStreamFilter {
  if (value === 'uploads' || value === 'reposts') return value;
  return 'all';
}

export function formatStreamAge(ms: number): string | null {
  if (!ms) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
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

export function streamTrackBadge(kind: 'upload' | 'repost', activityMs: number): 'NEW TRACK' | 'UPLOAD' | 'REPOSTED' {
  if (kind === 'repost') return 'REPOSTED';
  if (activityMs > 0 && Date.now() - activityMs <= STREAM_NEW_WINDOW_MS) return 'NEW TRACK';
  return 'UPLOAD';
}

export function streamPlaylistBadge(isAlbum: boolean, kind: 'upload' | 'repost', activityMs: number): string {
  const noun = isAlbum ? 'ALBUM' : 'SET';
  if (kind === 'repost') return `REPOSTED ${noun}`;
  if (activityMs > 0 && Date.now() - activityMs <= STREAM_NEW_WINDOW_MS) return `NEW ${noun}`;
  return noun;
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
      <div className="grid grid-cols-2 gap-3 sm:gap-4 min-[980px]:grid-cols-3 min-[1220px]:grid-cols-4 min-[1540px]:grid-cols-5" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <SkeletonBlock key={i} aspectRatio="1 / 1" radius="16px" />
        ))}
      </div>
    </div>
  );
}
