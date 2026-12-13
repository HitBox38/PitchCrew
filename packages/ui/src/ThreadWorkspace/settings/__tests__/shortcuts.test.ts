import { afterEach, expect, it, vi } from 'vitest';
import { settingsOverlayOpen } from '../useFindShortcut.ts';

afterEach(() => vi.unstubAllGlobals());

it.each(['dialog-overlay', 'sheet-overlay'])(
  'defers to a Base UI %s before focus moves',
  (slot) => {
    vi.stubGlobal('document', {
      querySelector: (selector: string) => (selector.includes(`[data-slot="${slot}"]`) ? {} : null),
      querySelectorAll: () => [],
    });
    expect(settingsOverlayOpen()).toBe(true);
  },
);

it.each(['dialog', 'alertdialog', 'menu', 'listbox'])(
  'defers to a visible %s without aria-modal',
  (role) => {
    const hidden = { closest: (selector: string) => (selector.includes('[hidden]') ? {} : null) };
    const popup = { closest: () => null };
    const nodes = [hidden];
    vi.stubGlobal('document', {
      querySelector: () => null,
      querySelectorAll: (selector: string) => (selector.includes(`[role="${role}"]`) ? nodes : []),
    });
    expect(settingsOverlayOpen()).toBe(false);
    nodes.push(popup);
    expect(settingsOverlayOpen()).toBe(true);
  },
);
