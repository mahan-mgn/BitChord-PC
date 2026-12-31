import { Disc3 } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { sizedArtwork, soundCloudArtworkFallback } from '@/lib/artwork';

interface ArtworkProps {
  src: string | null;
  /** The CSS pixel width it renders at, so the CDN is asked for that size (prompt §3). */
  displayWidth: number;
  /** width / height. */
  aspect?: number;
  radius?: CSSProperties['borderRadius'];
  className?: string;
  imgClassName?: string;
  /** Eager for above-the-fold heroes; lazy everywhere else. */
  eager?: boolean;
}

const frame = 'relative isolate w-full overflow-hidden bg-joe artwork-stroke [contain:layout_style_paint]';
const MAX_LOADED_ARTWORK = 2000;
const loadedArtworkUrls = new Set<string>();

function markArtworkLoaded(url: string) {
  if (loadedArtworkUrls.has(url)) return;
  if (loadedArtworkUrls.size >= MAX_LOADED_ARTWORK) {
    const oldest = loadedArtworkUrls.keys().next();
    if (!oldest.done) loadedArtworkUrls.delete(oldest.value);
  }
  loadedArtworkUrls.add(url);
}

/**
 * Fixed-aspect artwork: a neutral placeholder until the image decodes, then a
 * short fade (prompt §3). The 0.5px inner stroke is Apple's "has-borders"
 * treatment (report §1).
 */
export function Artwork({ src, displayWidth, aspect = 1, radius, className, imgClassName, eager }: ArtworkProps) {
  // googleusercontent answers bursts with 429 (lib/artwork.ts), and SoundCloud's
  // CDN can transiently close connections under load. Walk distinct URL variants
  // plus one delayed retry of the primary URL, then show a subtle placeholder icon.
  const [attempt, setAttempt] = useState(0);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setAttempt(0);
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [src]);

  const sized = src ? sizedArtwork(src, displayWidth, aspect) : null;
  const scFallback = sized ? soundCloudArtworkFallback(sized) : null;
  const baseCandidates = [sized, scFallback, src].filter(
    (u, idx, arr): u is string => Boolean(u) && arr.indexOf(u) === idx,
  );
  // Append one extra retry of the preferred URL so transient ERR_CONNECTION_CLOSED recovers.
  const candidates = sized ? [...baseCandidates, sized] : baseCandidates;
  const url = candidates[attempt] ?? null;
  const alreadyLoaded = Boolean(url && loadedArtworkUrls.has(url));
  const isScDefaultAvatar = Boolean(url && /sndcdn\.com\/images\/default_avatar/i.test(url));
  const iconSize = displayWidth <= 48 ? 16 : displayWidth <= 96 ? 22 : 30;
  return (
    <div
      className={className ? `${frame} ${className}` : frame}
      style={{ ...(aspect !== undefined ? { aspectRatio: String(aspect) } : {}), borderRadius: radius }}
    >
      {!url && (
        <div className="absolute inset-0 grid place-items-center text-tertiary/55" aria-hidden="true">
          <Disc3 size={iconSize} strokeWidth={1.6} />
        </div>
      )}
      {url && (
        <img
          key={`${url}#${attempt}`}
          data-loaded={alreadyLoaded ? '' : undefined}
          ref={(img) => {
            if (img && img.complete && img.naturalWidth > 0) {
              img.setAttribute('data-loaded', '');
              markArtworkLoaded(url);
            }
          }}
          className={`absolute inset-0 size-full object-cover ${
            alreadyLoaded ? 'opacity-100' : 'opacity-0 transition-opacity duration-250 ease-in data-loaded:opacity-100'
          }${isScDefaultAvatar ? ' [[data-theme=dark]_&]:invert [[data-theme=dark]_&]:opacity-55' : ''}${imgClassName ? ` ${imgClassName}` : ''}`}
          src={url}
          alt=""
          // googleusercontent throttles hotlinked images (429) by Referer;
          // without one every artwork on a page loads (measured on Artist).
          referrerPolicy="no-referrer"
          loading={eager || alreadyLoaded ? 'eager' : 'lazy'}
          decoding={alreadyLoaded ? 'sync' : 'async'}
          draggable={false}
          onLoad={(e) => {
            e.currentTarget.setAttribute('data-loaded', '');
            markArtworkLoaded(url);
          }}
          onError={() => {
            const next = attempt + 1;
            if (next >= candidates.length) {
              setAttempt(candidates.length);
              return;
            }
            const nextIsRetry = next >= baseCandidates.length;
            if (nextIsRetry || (!scFallback && attempt === 0)) {
              if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
              retryTimerRef.current = window.setTimeout(() => {
                retryTimerRef.current = null;
                setAttempt(next);
              }, 1200);
            } else {
              setAttempt(next);
            }
          }}
        />
      )}
    </div>
  );
}
