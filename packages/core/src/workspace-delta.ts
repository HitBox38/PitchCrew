import type { Snapshot } from './workspace.ts';

export const workspaceDeltaHeader = 'x-pitchcrew-workspace-delta';

export type WorkspacePatch =
  | { value: unknown }
  | { fields: Record<string, WorkspacePatch>; remove?: string[] }
  | {
      rows: {
        /** Updates, removals and order refer to positions in the exact base array. */
        update?: [number, WorkspacePatch][];
        remove?: number[];
        order?: number[];
        /** Inserts use their final position and are applied from left to right. */
        insert?: [number, unknown][];
      };
    };

export interface WorkspaceDelta {
  kind: 'workspace-delta';
  base: string;
  patch?: WorkspacePatch;
}

const applyPatch = (base: unknown, patch: WorkspacePatch): unknown => {
  if ('value' in patch) return patch.value;
  if ('rows' in patch) {
    if (!Array.isArray(base)) throw new Error('Expected a workspace collection.');
    const { update, remove, order, insert } = patch.rows;
    const updates = new Map(update);
    const removed = new Set(remove);
    const positions = order ?? [...base.keys()].filter((index) => !removed.has(index));
    const values = positions.map((index) => {
      if (!Object.hasOwn(base, index)) throw new Error('Unknown workspace row.');
      const change = updates.get(index);
      return change ? applyPatch(base[index], change) : base[index];
    });
    for (const [index, value] of insert ?? []) values.splice(index, 0, value);
    return values;
  }
  if (!base || typeof base !== 'object' || Array.isArray(base))
    throw new Error('Expected a workspace record.');
  const previous = base as Record<string, unknown>;
  const removed = new Set(patch.remove);
  const fields = Object.entries(previous).filter(([key]) => !removed.has(key));
  const updates = Object.entries(patch.fields).map(([key, change]) => [
    key,
    applyPatch(Object.hasOwn(previous, key) ? previous[key] : undefined, change),
  ]);
  return Object.fromEntries([...fields, ...updates]);
};

export const applyWorkspaceDelta = (snapshot: Snapshot, delta: WorkspaceDelta): Snapshot =>
  delta.patch ? (applyPatch(snapshot, delta.patch) as Snapshot) : snapshot;
