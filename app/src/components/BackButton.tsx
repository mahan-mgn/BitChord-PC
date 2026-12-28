import { ChevronLeft } from 'lucide-react';
import { useNavigate } from 'react-router';

const base =
  'inline-grid size-9 flex-none place-items-center rounded-full transition-[background-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-key';

const variants = {
  // On the page: the same quiet grey circle as the artwork actions.
  default: 'bg-quinary text-primary hover:bg-quaternary',
  // Over hero artwork: a smoky frosted-glass circle with a specular rim so it stays clear on pure white or pure black backdrops.
  overlay:
    'bg-(--glass-overlay-bg,rgba(38,38,42,0.52)) [color:var(--hero-artist-icon,var(--artist-icon,#ffffff))] [backdrop-filter:blur(22px)_saturate(180%)] shadow-[0_4px_16px_rgba(0,0,0,0.28),inset_0_0_0_1px_var(--glass-overlay-ring,rgba(255,255,255,0.26)),inset_0_1px_0_var(--glass-overlay-highlight,rgba(255,255,255,0.34))] hover:bg-(--glass-overlay-hover,rgba(54,54,60,0.68))',
};

/** Pure frosted-glass circular icon button shared by hero overlay controls. */
export const overlayGlassButtonClass = `${base} ${variants.overlay}`;

interface NavigationEntryLike {
  url?: string | null;
  index?: number;
}

interface NavigationApiLike {
  canGoBack?: boolean;
  currentEntry?: NavigationEntryLike | null;
  entries?: () => NavigationEntryLike[];
}

function originKey(url: string): string | null {
  try {
    const { protocol, host } = new URL(url);
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
}

/**
 * Checks whether stepping back stays inside the app. Prefers the Navigation
 * API so a corrupted `history.state.idx` (e.g. `NaN`, where `NaN > 0` is false
 * and `??` does not replace it) never forces Back to jump to `/home`.
 */
export function canNavigateBack(win: Window = window): boolean {
  const nav = (win as Window & { navigation?: NavigationApiLike }).navigation;
  if (nav && typeof nav.entries === 'function' && nav.currentEntry && typeof nav.currentEntry.index === 'number') {
    const prev = nav.entries()[nav.currentEntry.index - 1];
    if (!prev) return false;
    if (!prev.url) return Boolean(nav.canGoBack);
    const prevOrigin = originKey(prev.url);
    const currentOrigin =
      win.location.origin && win.location.origin !== 'null'
        ? win.location.origin
        : originKey(win.location.href);
    return Boolean(prevOrigin && currentOrigin && prevOrigin === currentOrigin);
  }
  const index = (win.history.state as { idx?: unknown } | null)?.idx;
  return typeof index === 'number' && Number.isFinite(index) && index > 0;
}

/**
 * The chevron at the top of a detail page. It steps back through the history
 * it came from, and falls back to `fallback` when the page was opened directly
 * (an invite link, a fresh window) and there is nowhere to step back to.
 */
export function BackButton({
  className = '',
  fallback = '/home',
  label = 'Back',
  variant = 'default',
}: {
  className?: string;
  fallback?: string;
  label?: string;
  variant?: keyof typeof variants;
}) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={`${base} ${variants[variant]} ${className}`}
      aria-label={label}
      title={label}
      onClick={() => {
        if (canNavigateBack()) navigate(-1);
        else navigate(fallback);
      }}
    >
      <ChevronLeft size={20} strokeWidth={2.2} />
    </button>
  );
}
