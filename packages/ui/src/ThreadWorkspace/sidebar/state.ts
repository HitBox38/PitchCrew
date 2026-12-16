import { useState } from 'react';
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

/** Saved state from an older build, another tab or a hand edit is checked field by field. */
export const parseSaved = (raw: unknown): Saved => {
  if (!raw || typeof raw !== 'object') return { scope: 'All', shelves: {}, projects: {} };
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
};

const read = (): Saved => {
  try {
    return parseSaved(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
  } catch {
    return parseSaved(null);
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

// Where the user folded each project this session. A fold holds there and away from the project;
// reaching one of its threads from anywhere else shows it, as an opened thread always shows.
const heldAt = new Map<string, string>();

/**
 * Whether a project shows its threads. It opens by default while selected or revealed by results,
 * and only a departure from that default is saved. `place` is the selected thread, or 'new' for a
 * draft, so a saved fold yields to a thread opened from elsewhere without forgetting itself.
 */
export const projectOpen = (
  choice: boolean | undefined,
  fallback: boolean,
  place: string | undefined,
  held: string | undefined,
) => (choice === false && place && held !== place ? fallback : (choice ?? fallback));

/** Results fold locally: a search never rewrites the browsing layout. */
export const useProjectOpen = (key: string, fallback: boolean, place?: string, reveal = false) => {
  const choice = useSidebarState((state) => state.projects[key]);
  const expandProject = useSidebarState((state) => state.expandProject);
  const [local, setLocal] = useState<boolean>();
  if (reveal) {
    const open = local ?? fallback;
    return { open, toggle: () => setLocal(!open) };
  }
  const open = projectOpen(choice, fallback, place, heldAt.get(key));
  const toggle = () => {
    if (open && place) heldAt.set(key, place);
    expandProject(key, !open === fallback ? undefined : !open);
  };
  return { open, toggle };
};
