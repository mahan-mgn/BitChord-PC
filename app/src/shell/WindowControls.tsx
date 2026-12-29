import { Minus, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { desktop } from '@/desktop';
import { useCurrentPageTint } from '@/lib/usePageTint';
import { useUi } from '@/state/ui';

/**
 * Custom window controls for the frameless Electron desktop app.
 * Renders minimize, maximize and close buttons that follow the
 * app's colour scheme and active artwork/artist page tint
 * (`data-tint` tokens in tokens.css).
 *
 * On the web (no desktop API) or on macOS (which keeps its own
 * traffic-light controls in titleBarStyle: 'hidden'), nothing
 * renders.
 */
export function WindowControls() {
  const pageTint = useCurrentPageTint();
  const fullScreen = useUi((s) => s.fullScreen);
  const mac = desktop?.platform === 'darwin';
  const [windowFullScreen, setWindowFullScreen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // macOS keeps its native traffic lights even with the title bar hidden. They sit
  // over the page, so the full-screen player (with chrome of its own) hides them
  // while it is open. Entering or leaving OS full screen is when macOS resets them,
  // so the choice is applied again then; OS full screen alone never hides them, or
  // the menu-bar reveal would have no buttons to leave it with.
  useEffect(() => {
    if (!mac || !desktop?.window) return;
    void desktop.window.state().then((s) => setWindowFullScreen(s.fullscreen));
    return desktop.window.onStateChange?.((s) => setWindowFullScreen(s.fullscreen));
  }, [mac]);
  useEffect(() => {
    if (mac) desktop?.windowControls?.setVisible?.(!fullScreen);
    // windowFullScreen is a dependency only to re-apply the choice after macOS resets it.
  }, [mac, fullScreen, windowFullScreen]);

  useEffect(() => {
    if (mac || !desktop?.windowControls) return;
    const scroller = document.getElementById('scrollable-page');
    if (!scroller) return;
    const update = () => setScrolled(scroller.scrollTop > 16);
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    return () => scroller.removeEventListener('scroll', update);
  }, [mac]);

  if (!desktop?.windowControls) return null;
  // macOS uses its native traffic lights even with titleBarStyle:'hidden'.
  if (mac) return null;

  const controls = desktop.windowControls;

  const showBackdrop = !fullScreen && (scrolled || Boolean(pageTint));
  const btn =
    'inline-grid size-11 place-items-center text-secondary transition-colors duration-150 hover:text-primary hover:bg-quinary';

  return (
    <div
      className={`fixed top-0 right-0 z-(--z-web-chrome) flex transition-[background-color,backdrop-filter,box-shadow] duration-150 ${
        showBackdrop
          ? 'rounded-bl-[12px] bg-[color-mix(in_srgb,var(--page-tint,var(--pageBG))_78%,rgba(18,18,22,0.42))] shadow-[0_2px_12px_rgba(0,0,0,0.22),inset_0_0_0_0.5px_rgba(255,255,255,0.14)] [backdrop-filter:blur(18px)_saturate(1.5)]'
          : ''
      }`}
      data-tint={pageTint ? (pageTint.dark ? 'dark' : 'light') : undefined}
      style={
        {
          WebkitAppRegion: 'no-drag',
          ...(pageTint ? { '--page-tint': pageTint.background } : {}),
        } as React.CSSProperties
      }
    >
      <button className={btn} onClick={() => controls.minimize()} aria-label="Minimize">
        <Minus size={16} strokeWidth={1.5} />
      </button>
      <button className={btn} onClick={() => controls.maximize()} aria-label="Maximize">
        <Square size={13} strokeWidth={1.5} />
      </button>
      <button
        className="inline-grid size-11 place-items-center text-secondary transition-colors duration-150 hover:bg-red hover:text-white"
        onClick={() => controls.close()}
        aria-label="Close"
      >
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}
