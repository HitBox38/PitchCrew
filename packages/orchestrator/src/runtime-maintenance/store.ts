import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { retiredRuntimeIds, runtimeIds } from '@pitchcrew/core';

const retired = new Set<string>(retiredRuntimeIds);
const stripRetired = (raw: unknown): unknown => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  const dropObject = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !retired.has(key)))
      : value;
  const dropLimits = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(
            ([key, entry]) =>
              !retired.has(key) &&
              !(
                entry &&
                typeof entry === 'object' &&
                retired.has(String((entry as { runtime?: unknown }).runtime))
              ),
          ),
        )
      : value;
  return {
    ...record,
    ...(Array.isArray(record.updates)
      ? {
          updates: record.updates.filter(
            (entry) =>
              !(
                entry &&
                typeof entry === 'object' &&
                retired.has(String((entry as { id?: unknown }).id))
              ),
          ),
        }
      : {}),
    ...('limits' in record ? { limits: dropLimits(record.limits) } : {}),
    ...('running' in record ? { running: dropObject(record.running) } : {}),
    ...('identities' in record ? { identities: dropObject(record.identities) } : {}),
    ...('lastHealth' in record ? { lastHealth: dropObject(record.lastHealth) } : {}),
  };
};

const update = z.object({
  id: z.enum(runtimeIds),
  status: z.enum(['unchecked', 'current', 'available', 'unknown']),
  installedVersion: z.string().max(100),
  latestVersion: z.string().max(100).nullable(),
  checkedAt: z.iso.datetime().nullable(),
  lastSuccessAt: z.iso.datetime().nullable(),
  detail: z.string().max(1000),
  installer: z.string().max(100),
  canUpdate: z.boolean(),
  manualCommand: z.string().max(2000),
  operation: z
    .object({
      id: z.uuid(),
      stage: z.enum(['preparing', 'updating', 'verifying', 'succeeded', 'failed', 'interrupted']),
      startedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
      detail: z.string().max(1000),
      output: z.string().max(16000),
    })
    .optional(),
});
const schema = z.object({
  limits: z
    .record(
      z.string(),
      z.object({
        runtime: z.enum(runtimeIds),
        resetAt: z.iso.datetime().nullable(),
        detail: z.string().max(1500),
      }),
    )
    .default({}),
  version: z.literal(1),
  automatic: z.boolean(),
  nextCheckAt: z.iso.datetime().nullable(),
  updates: z.array(update).max(13),
  running: z.record(z.string(), z.number().int().positive()).default({}),
  identities: z.record(z.string(), z.string().max(10_000)).default({}),
  // Last version-check result per runtime, shown while the startup check runs; never used to launch.
  // Invalid saved health is dropped without discarding the rest of the file.
  lastHealth: z
    .partialRecord(
      z.enum(runtimeIds),
      z.object({
        available: z.boolean(),
        version: z.string().max(100),
        checkedAt: z.iso.datetime(),
      }),
    )
    .default({})
    .catch({}),
});
export class RuntimeMaintenanceStore {
  readonly path: string;
  state: z.infer<typeof schema> = {
    limits: {},
    version: 1,
    automatic: true,
    nextCheckAt: null,
    updates: [],
    running: {},
    identities: {},
    lastHealth: {},
  };
  constructor(directory: string) {
    this.path = join(directory, 'runtime-maintenance.json');
    if (!existsSync(this.path)) return;
    try {
      this.state = schema.parse(stripRetired(JSON.parse(readFileSync(this.path, 'utf8'))));
    } catch {
      /* Rebuild invalid metadata on the next check. */
    }
  }
  save = () => {
    const state = schema.parse(this.state);
    writeFileSync(`${this.path}.tmp`, JSON.stringify(state) + '\n', { mode: 0o600 });
    renameSync(`${this.path}.tmp`, this.path);
  };
}
