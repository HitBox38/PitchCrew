import type { Role } from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { capabilityDefaults } from '../../agent-capabilities.ts';
import { capabilityDiff } from '../summary.ts';

const role = {
  id: 'writer',
  name: 'Writer',
  instructions: 'Draft the packet.',
  capabilities: { ...capabilityDefaults },
} as unknown as Role;

describe('capabilityDiff', () => {
  it('keeps only capabilities that would change', () => {
    const { changed, unchanged } = capabilityDiff(role, {
      ...capabilityDefaults,
      readApplications: true,
    });
    expect(changed).toEqual([
      expect.objectContaining({ key: 'readApplications', before: false, after: true }),
    ]);
    expect(unchanged).toBe(Object.keys(capabilityDefaults).length - 1);
  });
});
