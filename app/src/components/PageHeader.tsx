import type { ReactNode } from 'react';
import { desktop } from '@/desktop';
import { useUi } from '@/state/ui';
import { BackButton } from './BackButton';

/** The page title row (report §1, `.header-nav`), with a way back on sub-pages and optional right-side controls. */
export function PageHeader({
  title,
  back = false,
  fallback,
  right,
}: {
  title: string;
  back?: boolean;
  fallback?: string;
  right?: ReactNode;
}) {
  const sidePanelOpen = useUi((s) => Boolean(s.sidePanel) && !s.fullScreen);
  const hasOverlayControls = Boolean(desktop?.windowControls && desktop.platform !== 'darwin') && !sidePanelOpen;
  return (
    <div className="mx-(--body-gutter) pt-8">
      <div className={`flex flex-wrap items-center justify-between gap-3${right && hasOverlayControls ? ' pr-[116px]' : ''}`}>
        <div className="flex min-w-0 items-center gap-3">
          {back && <BackButton fallback={fallback} />}
          <h1 className="min-w-0 truncate type-header-emphasized">{title}</h1>
        </div>
        {right && <div className="flex-none">{right}</div>}
      </div>
    </div>
  );
}
