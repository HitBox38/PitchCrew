import { describe, expect, it } from 'vitest';
import { requestStatus, statusTone } from '../helpers.ts';

describe('clay turn beads', () => {
  it('shows the most pressing delivery of a queued request', () => {
    expect(requestStatus(['completed', 'failed', 'queued'])).toBe('failed');
    expect(requestStatus(['queued', 'paused'])).toBe('paused');
    expect(requestStatus(['queued', 'running'])).toBe('running');
    expect(requestStatus(['completed'])).toBe('completed');
    expect(statusTone('paused')).toBe('ochre');
  });
});
