import { describe, expect, it } from 'vitest';
import type { LensRow } from '@/lib/crew-lens.ts';
import { keptOrder } from '../helpers.ts';

describe('the lens order', () => {
  const lensRow = (roleId: string, idle = false): LensRow => ({
    roleId,
    name: roleId,
    meta: '',
    pebble: undefined,
    live: false,
    items: [],
    idle,
    urgency: Infinity,
  });
  const ids = (rows: readonly LensRow[]) => rows.map((row) => row.roleId);

  it('adds agents that get busy later after the rest, in roster order, and drops idle ones', () => {
    const rows = [
      lensRow('scout'),
      lensRow('writer', true),
      lensRow('tracker'),
      lensRow('reviewer'),
      lensRow('submitter'),
    ];
    expect(ids(keptOrder(['submitter', 'writer', 'reviewer'], rows))).toEqual([
      'submitter',
      'reviewer',
      'scout',
      'tracker',
    ]);
  });
});
