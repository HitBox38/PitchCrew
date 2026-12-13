import type { Card, Role, Snapshot } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { productSetupProperties } from '../product.ts';
import { sanitizeEvent } from '../helpers.ts';

const data = {
  profile: [{ name: 'private-path.md', content: 'Private profile notes' }],
  cards: [{ id: 'private-job', sample: true } as Card],
  roles: (['scout', 'writer', 'reviewer'] as const).map(
    (workflow) =>
      ({
        id: `private-${workflow}`,
        workflow,
        runtime: 'codex',
        enabled: true,
      }) as Role,
  ),
  runtimes: [{ id: 'codex', available: true, applicationIsolation: true }],
} as unknown as Snapshot;

describe('product setup observations', () => {
  it('reuses readiness rules and exposes only three booleans without replaying saved actions', () => {
    expect(productSetupProperties(null)).toBeUndefined();
    expect(productSetupProperties(data)).toEqual({
      profile_ready: true,
      crew_ready: true,
      job_ready: false,
    });
    expect(productSetupProperties({ ...data, cards: [{ sample: false } as Card] })).toEqual({
      profile_ready: true,
      crew_ready: true,
      job_ready: true,
    });
    expect(productSetupProperties({ ...data, runtimes: [] })?.crew_ready).toBe(false);
    expect(
      sanitizeEvent({
        event: 'workspace_setup_observed',
        properties: { ...data, ...productSetupProperties(data) },
      })?.properties,
    ).toEqual({
      profile_ready: true,
      crew_ready: true,
      job_ready: false,
      $geoip_disable: true,
      $process_person_profile: false,
    });
  });
});
