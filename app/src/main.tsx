import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { queryClient } from '@/lib/queryClient';
import { routes } from '@/routes';
import '@/styles/global.css';

// Heal corrupted React Router `history.state.idx` values (e.g. `NaN`, which
// fails React Router's `index == null` check and persists across reloads).
try {
  const state = window.history.state as Record<string, unknown> | null;
  if (state && 'idx' in state && (typeof state.idx !== 'number' || !Number.isFinite(state.idx))) {
    const nav = (window as Window & { navigation?: { currentEntry?: { index?: number } } }).navigation;
    const nextIdx =
      typeof nav?.currentEntry?.index === 'number' && Number.isFinite(nav.currentEntry.index)
        ? nav.currentEntry.index
        : 0;
    window.history.replaceState({ ...state, idx: nextIdx }, '');
  }
} catch {
  // Ignore history access errors in restricted environments.
}

const router = createBrowserRouter(routes);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
