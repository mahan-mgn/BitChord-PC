import { Loader2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';

/** A page-sized message, centred: also the Spotify page's sign-in invitation. */
export const stateStyles = {
  state: 'mx-auto my-20 flex max-w-[420px] flex-col items-center gap-2 px-(--body-gutter) text-center',
  title: 'type-title-2-emphasized',
  detail: 'type-body-tall text-secondary',
  button: 'mt-3 inline-flex h-8 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white',
};

/** In place of a YouTube page when the extension isn't installed (prompt §1): an invitation, not an error. */
export function NeedsExtension({ what = 'YouTube Music' }: { what?: string }) {
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>Browse {what} with the BitChord extension</p>
      <p className={stateStyles.detail}>
        The extension lets this page reach YouTube Music from your own browser. Addons and lyrics work without it.
      </p>
      <PrefetchLink to="/extension" className={stateStyles.button}>
        Get the Extension
      </PrefetchLink>
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>Couldn’t load this page</p>
      <p className={stateStyles.detail}>{error instanceof Error ? error.message : String(error)}</p>
      <button className={stateStyles.button} onClick={onRetry}>
        Try Again
      </button>
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>{title}</p>
      {detail && <p className={stateStyles.detail}>{detail}</p>}
    </div>
  );
}

/** A later page of a long list failed: what's loaded stays, with a way to try again. */
export function LoadMoreError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex items-center justify-center gap-2.5 px-(--body-gutter) pt-6 pb-10 type-callout text-secondary">
      <span>Couldn’t load more.</span>
      <button className="type-callout-emphasized text-key" onClick={onRetry}>
        Try Again
      </button>
    </div>
  );
}

/** Infinite-scroll sentinel + clickable Load More pill for paginated lists. */
export function LoadMoreFooter({
  hasNextPage,
  isFetchingNextPage,
  isError,
  onLoadMore,
  autoLoad = true,
  label = 'Load more',
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isError?: boolean;
  onLoadMore: () => void;
  autoLoad?: boolean;
  label?: string;
}) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoLoad || !hasNextPage || isFetchingNextPage || isError) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore();
      },
      { root: document.getElementById('scrollable-page'), rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [autoLoad, hasNextPage, isFetchingNextPage, isError, onLoadMore]);

  if (isError) return <LoadMoreError onRetry={onLoadMore} />;
  if (!hasNextPage) return null;

  return (
    <div ref={sentinelRef} className="flex items-center justify-center px-(--body-gutter) pt-5 pb-8">
      <button
        type="button"
        onClick={onLoadMore}
        disabled={isFetchingNextPage}
        className="inline-flex h-8 items-center gap-2 rounded-pill bg-quinary px-4 type-callout-emphasized text-primary transition-colors hover:bg-quaternary disabled:opacity-60"
      >
        {isFetchingNextPage && <Loader2 size={14} className="animate-spin" />}
        <span>{isFetchingNextPage ? 'Loading…' : label}</span>
      </button>
    </div>
  );
}
