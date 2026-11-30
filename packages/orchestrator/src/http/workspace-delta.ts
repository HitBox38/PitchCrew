import type { Snapshot } from '@pitchcrew/core';
import type { WorkspaceDelta, WorkspacePatch } from '@pitchcrew/core/workspace-delta';
import { isDeepStrictEqual } from 'node:util';

const recordOf = (value: unknown): Record<string, unknown> | undefined => {
  if (!value || typeof value !== 'object') return;
  const prototype = Object.getPrototypeOf(value);
  if (prototype === Object.prototype || prototype === null) return value as Record<string, unknown>;
};

const rowKey = (value: unknown) => {
  const record = recordOf(value);
  if (typeof record?.id === 'string' || typeof record?.id === 'number') return record.id;
  // Profile notes have names instead of IDs.
  return typeof record?.name === 'string' ? record.name : undefined;
};

const rowPositions = (rows: unknown[]) => {
  const positions = new Map<string | number, number>();
  for (const [index, row] of rows.entries()) {
    const key = rowKey(row);
    if (key === undefined || positions.has(key)) return;
    positions.set(key, index);
  }
  return positions;
};

const diffRows = (before: unknown[], after: unknown[]): WorkspacePatch | undefined => {
  const previous = rowPositions(before);
  const next = rowPositions(after);
  if (!previous || !next) return { value: after };

  const rows: Extract<WorkspacePatch, { rows: unknown }>['rows'] = {};
  const order: number[] = [];
  let reordered = false;
  for (const [key, index] of next) {
    const baseIndex = previous.get(key);
    if (baseIndex === undefined) {
      (rows.insert ??= []).push([index, after[index]]);
      continue;
    }
    if (baseIndex < (order.at(-1) ?? -1)) reordered = true;
    order.push(baseIndex);
    const change = diff(before[baseIndex], after[index]);
    if (change) (rows.update ??= []).push([baseIndex, change]);
  }
  if (reordered) rows.order = order;
  else {
    for (const [key, index] of previous) if (!next.has(key)) (rows.remove ??= []).push(index);
  }
  if (Object.keys(rows).length) return { rows };
};

const diff = (before: unknown, after: unknown): WorkspacePatch | undefined => {
  if (isDeepStrictEqual(before, after)) return;
  if (Array.isArray(before) && Array.isArray(after)) return diffRows(before, after);
  const previous = recordOf(before);
  const next = recordOf(after);
  if (!previous || !next) return { value: after };

  const fields = Object.fromEntries(
    Object.entries(next).flatMap(([key, value]) => {
      if (value === undefined) return [];
      const change = diff(Object.hasOwn(previous, key) ? previous[key] : undefined, value);
      return change ? [[key, change]] : [];
    }),
  );
  const remove = Object.keys(previous).filter(
    (key) => previous[key] !== undefined && (!Object.hasOwn(next, key) || next[key] === undefined),
  );
  if (remove.length || Object.keys(fields).length)
    return { fields, ...(remove.length ? { remove } : {}) };
};

export const workspaceDelta = (
  base: string,
  before: Snapshot,
  after: Snapshot,
): WorkspaceDelta => ({
  kind: 'workspace-delta',
  base,
  patch: diff(before, after),
});
