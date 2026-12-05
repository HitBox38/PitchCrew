import { describe, expect, it } from 'vitest';
import { readSeen, writeSeen } from '../../../hooks/useHomeSeen.ts';

describe('the device’s last-seen mark', () => {
  it('survives blocked or missing storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readSeen(blocked)).toBeNull();
    expect(() => writeSeen(new Date(), blocked)).not.toThrow();
    expect(readSeen(null)).toBeNull();
  });
});
