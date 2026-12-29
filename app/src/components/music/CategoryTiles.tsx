import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PrefetchLink } from '@/components/PrefetchLink';
import { firstBrowseArtwork } from '@/data/music/mappers';
import { browseQuery, useYouTubeReady } from '@/data/music/queries';
import { findSoundCloudGenreSpec } from '@/data/soundcloud/catalog';
import { soundCloudGenreArtworkQuery } from '@/data/soundcloud/queries';
import { useSoundCloudAvailable } from '@/extension/useSoundCloudAuth';
import { sizedArtwork } from '@/lib/artwork';
import type { Category, CategoryGroup } from '@/data/music/types';
import { browseHref } from './links';

/**
 * True once the element is near the viewport. Tile artwork loads the way
 * the phone's does — in the background, as tiles arrive — rather than in
 * one burst of browse requests for every category on the page.
 */
function useNearViewport<T extends HTMLElement>(rootMargin = '600px') {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (!('IntersectionObserver' in window)) {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, rootMargin]);
  return { ref, near };
}

const tile =
  'relative isolate flex aspect-video items-end overflow-hidden rounded-artwork-lg bg-[radial-gradient(120%_90%_at_100%_0%,color-mix(in_srgb,var(--tile-color)_70%,#fff)_0%,transparent_70%),linear-gradient(160deg,var(--tile-color),color-mix(in_srgb,var(--tile-color)_55%,#000))] px-3.5 py-3 text-white [contain:layout_style_paint] transition-[scale] duration-200 ease-panel hover:scale-[1.015]';

function CategoryTile({ category }: { category: Category }) {
  const { ready } = useYouTubeReady();
  const soundCloudAvailable = useSoundCloudAvailable();
  const { ref, near } = useNearViewport<HTMLLIElement>();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const isSoundCloudTile = category.link.browseId.startsWith('sc:genre:');
  const scSpec = isSoundCloudTile
    ? findSoundCloudGenreSpec(category.link.browseId.slice('sc:genre:'.length))
    : null;
  // The same query BrowsePage runs, so borrowing the cover also warms the
  // page the tile opens — the phone caches the shelves for the same reason.
  const browse = useQuery({ ...browseQuery(category.link), enabled: !isSoundCloudTile && ready && near });
  const scArtwork = useQuery({
    ...soundCloudGenreArtworkQuery(scSpec?.kind ?? 'top', scSpec?.genreUrn ?? 'soundcloud:genres:all-music'),
    enabled: isSoundCloudTile && soundCloudAvailable && near,
  });
  const borrowed = browse.data ? firstBrowseArtwork(browse.data) : null;
  const scThumb = isSoundCloudTile ? (scArtwork.data ?? null) : null;
  // The URL as served is a small shelf thumbnail; stretched over a tile it
  // pixelates. Ask the CDN for the rendered size, as Artwork does
  // everywhere else (prompt §3). Wide stills keep their fixed size.
  const artwork = scThumb
    ? sizedArtwork(scThumb, 480)
    : borrowed
      ? (borrowed.wide ? borrowed.thumbnail : sizedArtwork(borrowed.thumbnail, 480))
      : null;
  useEffect(() => {
    const img = imgRef.current;
    setLoaded(Boolean(artwork && img && img.complete && img.naturalWidth > 0));
  }, [artwork]);
  const fade = {
    opacity: loaded ? 1 : 0,
    transition: 'opacity 300ms ease',
  } as React.CSSProperties;
  return (
    <li ref={ref} className="[content-visibility:auto] [contain-intrinsic-size:auto_160px]">
      <PrefetchLink to={browseHref(category.link)} className={tile} style={{ '--tile-color': category.color } as React.CSSProperties}>
        {artwork && (
          <>
            <img
              ref={imgRef}
              src={artwork}
              alt=""
              // As with Artwork: googleusercontent throttles by Referer.
              referrerPolicy="no-referrer"
              decoding="async"
              draggable={false}
              onLoad={() => setLoaded(true)}
              className="absolute inset-0 size-full object-cover grayscale contrast-[1.05]"
              // Square covers in a 16:9 tile lose 44% of their height; the
              // crop window leans up (shows 11%–67%) so faces survive and
              // the bottom — where the tile's own label sits — is what goes.
              style={{ ...fade, objectPosition: '50% 25%' }}
            />
            {/*
              The phone's duotone, as blends: the greyscale cover multiplied
              by the stripe colour's highlight, screened by its shadow, so
              the photo reads as one tinted sleeve, not a pasted picture.
            */}
            <span
              aria-hidden="true"
              className="absolute inset-0 mix-blend-multiply"
              style={{ ...fade, background: 'color-mix(in srgb, var(--tile-color) 68%, #fff)' }}
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 mix-blend-screen"
              style={{ ...fade, background: 'color-mix(in srgb, var(--tile-color) 32%, #000)' }}
            />
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-3/4 bg-[linear-gradient(to_top,rgba(0,0,0,0.74)_0%,rgba(0,0,0,0.34)_52%,transparent_100%)]"
              style={fade}
            />
          </>
        )}
        {/* The solid stripe down the left, as on the phone. */}
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-2.5" style={{ background: 'var(--tile-color)' }} />
        <span className="relative type-title-2-emphasized [text-shadow:0_1px_10px_rgba(0,0,0,0.65)]">{category.title}</span>
      </PrefetchLink>
    </li>
  );
}

/**
 * Browse Categories bricks (report §6): 16:9 tiles, radius 10, the title at
 * the bottom left. Coloured from YouTube's own stripe colour per mood/genre,
 * with the category's first real cover borrowed as a duotone sleeve — the
 * moods page itself sends no artwork (YtMusicRepository.moodGenreArtwork).
 */
export function CategoryTiles({ groups }: { groups: CategoryGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <section key={group.title} className="pt-3" aria-label={group.title}>
          <h2 className="mx-(--body-gutter) type-title-2-emphasized">{group.title}</h2>
          {/* 4 columns at ≥1000px (or 3 when a group holds 6 tiles so rows stay balanced 3+3). */}
          <ul
            className={`mx-(--body-gutter) mt-3 mb-8 grid gap-5 max-[607px]:grid-cols-2 max-[607px]:gap-2.5 ${
              group.categories.length === 6 ? 'grid-cols-3' : 'grid-cols-4 max-lg:grid-cols-3'
            }`}
          >
            {group.categories.map((category) => (
              <CategoryTile key={`${category.title}-${category.link.params}`} category={category} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
