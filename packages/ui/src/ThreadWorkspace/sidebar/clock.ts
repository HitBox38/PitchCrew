import { useSyncExternalStore } from 'react';

// One shared minute tick. Only the time labels subscribe, so a tick never re-renders whole rows.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: number | undefined;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (timer === undefined) {
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      for (const notify of listeners) notify();
    }, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || timer === undefined) return;
    window.clearInterval(timer);
    timer = undefined;
  };
};
const read = () => now;

export const useMinute = () => useSyncExternalStore(subscribe, read, read);
