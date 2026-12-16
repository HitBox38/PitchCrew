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

/** Expanded, or folded at a thread. */
export type Fold = true | string;

interface Saved {
  scope: Scope;
  /** Shelves the user folded (true) or opened (false); absent shelves use their default. */
  shelves: Partial<Record<Shelf, boolean>>;
  /**
   * Projects the user expanded (true), or folded while on a thread (its id, or 'new' for a draft),
   * newest last. A fold remembers where it was made, so it holds there across reloads.
   */
  projects: Record<string, Fold>;
}

/** Saved state from an older build, another tab or a hand edit is checked field by field. */
export const parseSaved = (raw: unknown): Saved => {
  if (!raw || typeof raw !== 'object') return { scope: 'All', shelves: {}, projects: {} };
  const { scope, shelves, projects } = raw as Partial<Record<keyof Saved, unknown>>;
  const entries = (value: unknown, valid: (key: string, flag: unknown) => boolean) =>
    value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key, flag]) => valid(key, flag)))
      : {};
  return {
    scope: scopes.includes(scope as Scope) ? (scope as Scope) : 'All',
    shelves: entries(
      shelves,
      (key, flag) => shelfNames.includes(key as Shelf) && typeof flag === 'boolean',
    ),
    // Folds from an older build saved no thread and hold nowhere, so they are dropped.
    projects: entries(
      projects,
      (key, flag) =>
        /^(job|chat):[\w-]+$/.test(key) &&
        (flag === true || (typeof flag === 'string' && /^[\w-]{1,100}$/.test(flag))),
    ),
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
    expandProject: (key: string, fold?: Fold) => void;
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
    expandProject: (key, fold) => {
      const projects = { ...get().projects };
      delete projects[key];
      if (fold !== undefined) projects[key] = fold;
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

/**
 * Whether a project shows its threads. It opens by default while selected (`fallback`), and only a
 * departure from that default is saved. `place` is the selected thread, or 'new' for a draft. A fold
 * holds away from the project and at the thread where it was made, even after a reload; any other
 * thread or draft of the project shows through it, as an opened thread always shows.
 */
export const projectOpen = (choice: Fold | undefined, fallback: boolean, place?: string) => {
  if (choice === undefined) return fallback;
  if (choice === true) return true;
  return !!place && place !== choice && fallback;
};

/**
 * Results fold locally, for the search they answer (`reveal`): a search never rewrites the
 * browsing layout, and each new search or narrowing opens its matches again.
 */
export const useProjectOpen = (key: string, fallback: boolean, place?: string, reveal?: string) => {
  const choice = useSidebarState((state) => state.projects[key]);
  const expandProject = useSidebarState((state) => state.expandProject);
  const [local, setLocal] = useState<{ at: string; open: boolean }>();
  // A draft has no id to remember. Once the user leaves it, its fold has served its purpose and
  // the next new thread in this job opens to show itself.
  useEffect(() => {
    if (reveal === undefined && choice === 'new' && place !== 'new') expandProject(key);
  }, [reveal, choice, place, expandProject, key]);
  if (reveal !== undefined) {
    const open = local?.at === reveal ? local.open : fallback;
    return { open, toggle: () => setLocal({ at: reveal, open: !open }) };
  }
  const open = projectOpen(choice, fallback, place);
  const fold = fallback ? place : undefined;
  return { open, toggle: () => expandProject(key, open ? fold : fallback ? undefined : true) };
};
