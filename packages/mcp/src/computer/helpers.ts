import { createHash } from 'node:crypto';

export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Snapshot delivery and stale-annotation checks must use the same byte limit.
export const controlsFitInline = (controls: readonly unknown[]) =>
  Buffer.byteLength(JSON.stringify(controls)) <= 6 * 1024;
