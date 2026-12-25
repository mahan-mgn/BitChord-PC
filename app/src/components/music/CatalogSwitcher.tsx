import { SiSoundcloud, SiYoutubemusic } from 'react-icons/si';
import { useCatalogStore, useEffectiveCatalogSource, useSoundCloudUsable } from '@/state/catalog';

const pillGroup = 'inline-flex items-center gap-0.5 rounded-[9px] bg-segmented p-0.5';
const pillButton =
  'inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-[4px] type-callout-emphasized text-secondary transition-colors aria-pressed:bg-segmented-selected aria-pressed:text-primary aria-pressed:shadow-[0_1px_3px_rgb(0_0_0/0.12)]';

/**
 * Compact YouTube Music / SoundCloud switcher rendered in headers and sidebar
 * whenever SoundCloud is enabled and supported by the host/extension.
 */
export function CatalogSwitcher({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const usable = useSoundCloudUsable();
  const source = useEffectiveCatalogSource();
  const setSource = useCatalogStore((s) => s.setSource);

  if (!usable) return null;

  return (
    <div
      className={[compact ? `${pillGroup} w-full` : pillGroup, className].filter(Boolean).join(' ')}
      role="group"
      aria-label="Music source"
    >
      <button
        type="button"
        className={compact ? `${pillButton} flex-1 justify-center px-2 py-1` : pillButton}
        aria-pressed={source === 'youtube'}
        onClick={() => setSource('youtube')}
      >
        <SiYoutubemusic size={13} className="shrink-0 text-[#ff0033]" aria-hidden="true" />
        <span className="truncate">{compact ? 'YouTube' : 'YouTube Music'}</span>
      </button>
      <button
        type="button"
        className={compact ? `${pillButton} flex-1 justify-center px-2 py-1` : pillButton}
        aria-pressed={source === 'soundcloud'}
        onClick={() => setSource('soundcloud')}
      >
        <SiSoundcloud size={14} className="shrink-0 text-[#ff5500]" aria-hidden="true" />
        <span className="truncate">SoundCloud</span>
      </button>
    </div>
  );
}
