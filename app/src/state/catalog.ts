import { create } from 'zustand';
import { useAddons } from '@/addons/store';
import { useSoundCloudAvailable } from '@/extension/useSoundCloudAuth';

export type CatalogSource = 'youtube' | 'soundcloud';

const STORAGE_KEY = 'bitchord.catalogSource';

function readStoredCatalog(): CatalogSource {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'soundcloud' ? 'soundcloud' : 'youtube';
  } catch {
    return 'youtube';
  }
}

interface CatalogStore {
  source: CatalogSource;
  setSource: (source: CatalogSource) => void;
}

export const useCatalogStore = create<CatalogStore>()((set) => ({
  source: readStoredCatalog(),
  setSource(source) {
    try {
      localStorage.setItem(STORAGE_KEY, source);
    } catch {
      // ignore storage failures
    }
    set({ source });
  },
}));

/** True when SoundCloud is available in the current host/extension and enabled in Sources. */
export function useSoundCloudUsable(): boolean {
  const available = useSoundCloudAvailable();
  const enabled = useAddons((s) => s.soundCloudEnabled);
  return available && enabled;
}

/** Active primary catalog source, automatically falling back to YouTube Music if SoundCloud is disabled/unavailable. */
export function useEffectiveCatalogSource(): CatalogSource {
  const stored = useCatalogStore((s) => s.source);
  const usable = useSoundCloudUsable();
  return usable ? stored : 'youtube';
}

export function setCatalogSource(source: CatalogSource): void {
  useCatalogStore.getState().setSource(source);
}
