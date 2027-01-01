import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PrefetchLink } from '@/components/PrefetchLink';
import { shelfHeader, shelfKinds, shelfList, shelfSection, type ShelfKind } from '@/components/shelf';
import type { MusicItem, Shelf, Track } from '@/data/music/types';
import type { QueueSource } from '@/playback/queue/timeline';
import { browseHref } from './links';
import { CircleLockup, SquareLockup, TrackLockup, VideoLockup } from './Lockups';
import { playList } from './play';

// Arrow buttons (report §2): 28×52 glass pills, only ≥1000px, shown on shelf hover.
const arrow =
  'absolute top-1/2 z-3 hidden h-13 w-7 -translate-y-1/2 place-items-center rounded-pill bg-thin-material text-secondary opacity-0 transition-[opacity,background-color,color] duration-(--duration-arrow) ease-linear hover:text-primary focus-visible:opacity-100 disabled:pointer-events-none lg:grid lg:enabled:group-hover/shelf:opacity-100 lg:enabled:group-focus-within/shelf:opacity-100 lg:enabled:group-hover/shelf:[backdrop-filter:saturate(180%)_blur(16px)]';

function renderItem(shelf: Shelf, item: MusicItem): ReactNode {
  switch (shelf.layout) {
    case 'tracks':
      return <TrackLockup item={item} />;
    case 'circle':
      return <CircleLockup item={item} />;
    // The shelf's kind sizes the column and the art's frame, so every card in
    // a row is the same height; each item keeps its own shape inside it: a
    // square cover in a video shelf sits centred in a 16:9 frame, and a music
    // video in a square shelf in a square one.
    case 'video':
    default: {
      const frame = shelf.layout === 'video' ? 16 / 9 : 1;
      return item.wide ? <VideoLockup item={item} frame={frame} /> : <SquareLockup item={item} frame={frame} />;
    }
  }
}

export function useShelfScroll<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const rafRef = useRef<number>(0);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft <= 2;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  const onScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [measure]);

  /** Pages by one viewport of columns, as Apple's arrows do. */
  const page = useCallback((direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const gutter = Number.parseFloat(getComputedStyle(el).paddingInlineStart) || 0;
    el.scrollBy({ left: direction * (el.clientWidth - gutter * 2), behavior: 'smooth' });
  }, []);

  return { ref, edges, onScroll, page };
}

export function ShelfArrows({
  edges,
  page,
}: {
  edges: { start: boolean; end: boolean };
  page: (direction: 1 | -1) => void;
}) {
  return (
    <>
      <button
        className={`${arrow} left-1.5`}
        aria-label="Previous Page"
        disabled={edges.start}
        onClick={() => page(-1)}
      >
        <ChevronLeft size={20} strokeWidth={2.4} />
      </button>
      <button
        className={`${arrow} right-1.5`}
        aria-label="Next Page"
        disabled={edges.end}
        onClick={() => page(1)}
      >
        <ChevronRight size={20} strokeWidth={2.4} />
      </button>
    </>
  );
}

/**
 * A shelf's scrolling row with Apple's hover arrows (report §2), around any
 * list items: the shelves below, and the artist page's Top Songs.
 */
export function ShelfScroller({
  kind,
  className = '',
  children,
}: {
  kind: ShelfKind;
  className?: string;
  children: ReactNode;
}) {
  const { ref, edges, onScroll, page } = useShelfScroll<HTMLUListElement>();

  return (
    <div className="group/shelf relative">
      <ul ref={ref} className={`${shelfList} ${shelfKinds[kind]} ${className}`} onScroll={onScroll}>
        {children}
      </ul>
      <ShelfArrows edges={edges} page={page} />
    </div>
  );
}

/** A shelf's title, a link with a chevron when there's a page behind it. */
export function ShelfTitle({ title, to, className }: { title: string; to?: string | null; className?: string }) {
  return (
    <div className={className ?? shelfHeader}>
      <h2 className="type-title-2-emphasized">
        {to ? (
          <PrefetchLink to={to} className="group/title inline-flex items-center gap-0.5">
            {title}
            <ChevronRight size={18} strokeWidth={2.6} className="text-secondary group-hover/title:text-primary" />
          </PrefetchLink>
        ) : (
          title
        )}
      </h2>
    </div>
  );
}

export const trackItem = (track: Track): MusicItem => ({
  kind: 'song',
  id: track.videoId,
  title: track.title,
  subtitle: track.album?.name ?? '',
  artists: track.artists,
  album: track.album,
  thumbnail: track.thumbnail,
  wide: track.video ?? false,
  durationSec: track.durationSec,
  explicit: track.explicit,
  preview: track.preview,
});

/** Splits an ordered list into page chunks of `cols * rows` items so each page fills row-major (left→right, top→bottom). */
export function chunkShelfRows<T>(items: readonly T[], cols: number, rows = 4): T[][] {
  const safeCols = Math.max(1, Math.floor(cols));
  const safeRows = Math.max(1, Math.floor(rows));
  const pageSize = safeCols * safeRows;
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += pageSize) {
    pages.push(items.slice(i, i + pageSize));
  }
  return pages;
}

function shelfColsForWidth(containerWidth: number): number {
  if (containerWidth >= 1280) return 4;
  if (containerWidth >= 940) return 3;
  if (containerWidth >= 560) return 2;
  return 1;
}

function RowMajorTrackShelfScroller({
  tracks,
  source,
  rows = 4,
}: {
  tracks: Track[];
  source: QueueSource;
  rows?: number;
}) {
  const { ref, edges, onScroll, page } = useShelfScroll<HTMLDivElement>();
  const [cols, setCols] = useState(() => {
    if (typeof window === 'undefined') return 3;
    return shelfColsForWidth(Math.max(320, window.innerWidth - 280));
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measureCols = () => {
      const style = getComputedStyle(el);
      const pad =
        (Number.parseFloat(style.paddingInlineStart) || 0) +
        (Number.parseFloat(style.paddingInlineEnd) || 0);
      const inner = el.clientWidth - pad;
      if (inner > 0) setCols(shelfColsForWidth(inner));
    };
    measureCols();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureCols);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  const pages = chunkShelfRows(tracks, cols, rows);
  const pageSize = cols * rows;

  return (
    <div className="group/shelf relative">
      <div
        ref={ref}
        onScroll={onScroll}
        className="-my-[15px] flex gap-5 overflow-x-auto overflow-y-hidden overscroll-x-none px-(--shelf-gutter,var(--body-gutter)) py-[15px] scroll-px-(--shelf-gutter,var(--body-gutter)) snap-x snap-mandatory scroll-smooth motion-reduce:scroll-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {pages.map((pageTracks, pageIdx) => (
          <ul
            key={pageIdx}
            className="grid w-full shrink-0 snap-start grid-flow-row gap-x-5 gap-y-0 *:min-w-0"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {pageTracks.map((track, localIdx) => {
              const globalIdx = pageIdx * pageSize + localIdx;
              return (
                <li key={track.videoId}>
                  <TrackLockup item={trackItem(track)} onPlay={() => playList(tracks, globalIdx, { source })} />
                </li>
              );
            })}
          </ul>
        ))}
      </div>
      <ShelfArrows edges={edges} page={page} />
    </div>
  );
}

/**
 * Songs in four rows, as the phone's Top Songs and Recently Played: any one
 * plays the whole shelf from there. Pass `flow="row"` to preserve strict
 * row-major reading/DOM/keyboard order across paged horizontal screens.
 */
export function TrackShelf({
  title,
  to,
  tracks,
  source,
  flow = 'column',
  layout = 'tracks',
}: {
  title: string;
  to?: string | null;
  tracks: Track[];
  source: QueueSource;
  flow?: 'column' | 'row';
  layout?: 'tracks' | 'square';
}) {
  return (
    <section className={shelfSection} aria-label={title}>
      <ShelfTitle title={title} to={to} />
      {layout === 'square' ? (
        <ShelfScroller kind="square">
          {tracks.map((track, i) => (
            <li key={track.videoId}>
              <SquareLockup
                item={trackItem(track)}
                onPlay={() => playList(tracks, i, { source })}
                source={source}
              />
            </li>
          ))}
        </ShelfScroller>
      ) : flow === 'row' ? (
        <RowMajorTrackShelfScroller tracks={tracks} source={source} />
      ) : (
        <ShelfScroller kind="tracks">
          {tracks.map((track, i) => (
            <li key={track.videoId}>
              <TrackLockup item={trackItem(track)} onPlay={() => playList(tracks, i, { source })} />
            </li>
          ))}
        </ShelfScroller>
      )}
    </section>
  );
}

/** A titled horizontal shelf (report §2): grid columns per breakpoint, scroll-snap, hover arrows. */
export function ShelfView({ shelf }: { shelf: Shelf }) {
  return (
    <section className={shelfSection} aria-label={shelf.title}>
      <ShelfTitle title={shelf.title} to={shelf.seeAll ? browseHref(shelf.seeAll) : null} />
      <ShelfScroller kind={shelf.layout}>
        {shelf.items.map((item, i) => (
          <li key={`${item.id}-${i}`}>{renderItem(shelf, item)}</li>
        ))}
      </ShelfScroller>
    </section>
  );
}

/** Shelves in order, each its own section. */
export function Shelves({ shelves }: { shelves: Shelf[] }) {
  return (
    <>
      {shelves.map((shelf, i) => (
        <ShelfView key={`${shelf.title}-${i}`} shelf={shelf} />
      ))}
    </>
  );
}
