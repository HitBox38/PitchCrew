import { create } from 'zustand';
import type { ThreadPlacement } from './threads.ts';

const storageKey = 'pitchcrew-thread-placement-v1';
type Positions = Record<string, ThreadPlacement>;
const read = (): Positions => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(
      Object.entries(raw).filter(
        ([key, value]) =>
          /^(job|chat):[\w-]+$/.test(key) &&
          (['pinned', 'unpinned', 'active', 'settled'].includes(value) || Number.isFinite(value)),
      ),
    );
  } catch {
    return {};
  }
};
export const usePlacements = create<{
  positions: Positions;
  place: (key: string, value?: ThreadPlacement) => void;
}>((set, get) => ({
  positions: read(),
  place: (key, value) => {
    const positions = { ...get().positions };
    delete positions[key];
    if (value !== undefined) positions[key] = value;
    set({ positions });
    try {
      localStorage.setItem(storageKey, JSON.stringify(positions));
    } catch {
      /* Session only. */
    }
  },
}));
