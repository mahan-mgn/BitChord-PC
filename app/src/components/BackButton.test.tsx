// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackButton, canNavigateBack } from './BackButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function makeMockWindow({
  origin = 'http://localhost:5173',
  historyState = null as unknown,
  entries = null as { url: string; index: number }[] | null,
  currentIndex = 0,
  canGoBack = false,
} = {}): Window {
  const base = {
    location: { origin, href: `${origin}/` },
    history: { state: historyState },
  } as unknown as Window;
  if (entries) {
    Object.defineProperty(base, 'navigation', {
      configurable: true,
      value: {
        canGoBack,
        currentEntry: entries[currentIndex] ?? { index: currentIndex },
        entries: () => entries,
      },
    });
  }
  return base;
}

describe('canNavigateBack', () => {
  it('returns true when Navigation API has a same-origin previous entry even if history.state.idx is NaN', () => {
    const win = makeMockWindow({
      origin: 'http://localhost:5173',
      historyState: { usr: null, key: 'abc', idx: Number.NaN },
      entries: [
        { url: 'http://localhost:5173/library/albums', index: 0 },
        { url: 'http://localhost:5173/soundcloud/playlist/123', index: 1 },
      ],
      currentIndex: 1,
      canGoBack: true,
    });
    expect(canNavigateBack(win)).toBe(true);
  });

  it('returns false when previous entry is cross-origin', () => {
    const win = makeMockWindow({
      origin: 'https://bitchord.in',
      historyState: { idx: 1 },
      entries: [
        { url: 'https://example.com/', index: 0 },
        { url: 'https://bitchord.in/invite/abc', index: 1 },
      ],
      currentIndex: 1,
      canGoBack: true,
    });
    expect(canNavigateBack(win)).toBe(false);
  });

  it('returns false on the first entry', () => {
    const win = makeMockWindow({
      origin: 'app://bitchord',
      historyState: { idx: 0 },
      entries: [{ url: 'app://bitchord/home', index: 0 }],
      currentIndex: 0,
      canGoBack: false,
    });
    expect(canNavigateBack(win)).toBe(false);
  });

  it('works with custom Electron app:// origin', () => {
    const win = makeMockWindow({
      origin: 'app://bitchord',
      historyState: { idx: Number.NaN },
      entries: [
        { url: 'app://bitchord/search?q=dorcci', index: 0 },
        { url: 'app://bitchord/soundcloud/playlist/123', index: 1 },
      ],
      currentIndex: 1,
      canGoBack: true,
    });
    expect(canNavigateBack(win)).toBe(true);
  });

  it('falls back to finite history.state.idx when Navigation API is unavailable', () => {
    expect(canNavigateBack(makeMockWindow({ historyState: { idx: 2 } }))).toBe(true);
    expect(canNavigateBack(makeMockWindow({ historyState: { idx: 0 } }))).toBe(false);
    expect(canNavigateBack(makeMockWindow({ historyState: { idx: Number.NaN } }))).toBe(false);
    expect(canNavigateBack(makeMockWindow({ historyState: null }))).toBe(false);
  });
});

describe('BackButton', () => {
  it('goes back to the previous route when history.state.idx is NaN and Navigation API reports a same-origin entry', () => {
    const originalNav = (window as unknown as { navigation?: unknown }).navigation;
    const originalState = window.history.state;
    window.history.replaceState({ idx: Number.NaN }, '');
    Object.defineProperty(window, 'navigation', {
      configurable: true,
      value: {
        canGoBack: true,
        currentEntry: { index: 1, url: `${window.location.origin}/playlist` },
        entries: () => [
          { index: 0, url: `${window.location.origin}/albums` },
          { index: 1, url: `${window.location.origin}/playlist` },
        ],
      },
    });

    try {
      act(() => {
        root.render(
          createElement(
            MemoryRouter,
            { initialEntries: ['/albums', '/playlist'], initialIndex: 1 },
            createElement(
              Routes,
              null,
              createElement(Route, { path: '/albums', element: createElement('div', { 'data-page': 'albums' }, 'Albums') }),
              createElement(Route, { path: '/home', element: createElement('div', { 'data-page': 'home' }, 'Home') }),
              createElement(Route, { path: '/playlist', element: createElement(BackButton) }),
            ),
          ),
        );
      });

      const button = host.querySelector<HTMLButtonElement>('button[aria-label="Back"]');
      expect(button).not.toBeNull();
      act(() => {
        button!.click();
      });
      expect(host.querySelector('[data-page="albums"]')).not.toBeNull();
      expect(host.querySelector('[data-page="home"]')).toBeNull();
    } finally {
      window.history.replaceState(originalState, '');
      if (originalNav === undefined) {
        delete (window as unknown as { navigation?: unknown }).navigation;
      } else {
        Object.defineProperty(window, 'navigation', { configurable: true, value: originalNav });
      }
    }
  });
});
