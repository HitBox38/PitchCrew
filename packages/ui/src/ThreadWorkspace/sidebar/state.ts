import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { shelfNames, type Shelf } from '../threads.ts';

export const scopes = ['All', 'Jobs', 'Chats'] as const;
export type Scope = (typeof scopes)[number];
export const narrowings = ['Unread', 'Needs you'] as const;
export type Narrowing = (typeof narrowings)[number];

const storageKey = 'pitchcrew-thread-sidebar-v1';
// Explicit project expansions are kept for the most recent projects only.
const projectLimit = 200;

interface Saved {
  scope: Scope;
  /** Shelves the user folded (true) or opened (false); absent shelves use their default. */
  shelves: Partial<Record<Shelf, boolean>>;
  /** Projects the user expanded (true) or collapsed (false), newest last. */
  projects: Record<string, boolean>;
}

const read = (): Saved => {
  const fallback: Saved = { scope: 'All', shelves: {}, projects: {} };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!raw || typeof raw !== 'object') return fallback;
    const { scope, shelves, projects } = raw as Partial<Record<keyof Saved, unknown>>;
    const booleans = (value: unknown, valid: (key: string) => boolean) =>
      value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value).filter(([key, flag]) => valid(key) && typeof flag === 'boolean'),
          )
        : {};
    return {
      scope: scopes.includes(scope as Scope) ? (scope as Scope) : 'All',
      shelves: booleans(shelves, (key) => shelfNames.includes(key as Shelf)),
      projects: booleans(projects, (key) => /^(job|chat):[\w-]+$/.test(key)),
    };
  } catch {
    return fallback;
  }
};

const write = (state: Saved) => {
  try {
    const { scope, shelves, projects } = state;
    localStorage.setItem(storageKey, JSON.stringify({ scope, shelves, projects }));
  } catch {
    /* Session only. */
  }
};

/** Device-local browsing context that survives Settings, Manage jobs and reloads. */
export const useSidebarState = create<
  Saved & {
    setScope: (scope: Scope) => void;
    foldShelf: (shelf: Shelf, folded: boolean) => void;
    expandProject: (key: string, open?: boolean) => void;
  }
>((set, get) => {
  const save = (next: Partial<Saved>) => {
    set(next);
    write(get());
  };
  return {
    ...read(),
    setScope: (scope) => save({ scope }),
    foldShelf: (shelf, folded) => save({ shelves: { ...get().shelves, [shelf]: folded } }),
    expandProject: (key, open) => {
      const projects = { ...get().projects };
      delete projects[key];
      if (open !== undefined) projects[key] = open;
      const keys = Object.keys(projects);
      for (const stale of keys.slice(0, Math.max(0, keys.length - projectLimit)))
        delete projects[stale];
      save({ projects });
    },
  };
});

/**
 * The list's scroll offset and the place it last revealed outlive the list itself, so a detour
 * through Settings or Manage jobs returns to the same spot instead of jumping to the open thread.
 */
export const listScroll = { top: 0, place: '' };

// The place each project last saw, kept across remounts so a detour does not forget it.
const seen = new Map<string, string | undefined>();

/**
 * A project opens by default while it is selected or revealed by results. Only a departure from
 * that default is remembered, so selection keeps its say. A thread opened from elsewhere (history,
 * the palette, a link, a new draft) shows itself, even in a project the user had folded. Results
 * fold locally: a search never rewrites the browsing layout.
 */
export const useProjectOpen = (key: string, fallback: boolean, place?: string, reveal = false) => {
  const choice = useSidebarState((state) => state.projects[key]);
  const expandProject = useSidebarState((state) => state.expandProject);
  const [local, setLocal] = useState<boolean>();
  useEffect(() => {
    const known = seen.has(key);
    const last = seen.get(key);
    seen.set(key, place);
    if (known && last !== place && place && choice === false) expandProject(key);
  }, [place, choice, expandProject, key]);
  if (reveal) {
    const open = local ?? fallback;
    return { open, toggle: () => setLocal(!open) };
  }
  const open = choice ?? fallback;
  return { open, toggle: () => expandProject(key, !open === fallback ? undefined : !open) };
};
