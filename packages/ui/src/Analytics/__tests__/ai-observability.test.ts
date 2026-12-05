import { describe, expect, it, vi } from 'vitest';
import { createAnalytics } from '../client.ts';
import { sanitizeEvent } from '../helpers.ts';

const properties = {
  $ai_trace_id: 'b7cf24c4-2c2e-4fda-85d3-b4b45c6a1798',
  mode: 'chat',
  outcome: 'completed',
  $ai_latency: 2.5,
};
describe('AI renderer consent and content boundary', () => {
  it('retains only bounded process exit details on failed runtime observations', () => {
    const failed = { ...properties, outcome: 'failed', failure_category: 'process_exit' };
    const sanitize = (input: Record<string, unknown>) =>
      sanitizeEvent({
        event: '$ai_trace',
        properties: { ...failed, ...input },
      })?.properties;
    expect(
      sanitize({ runtime_exit_code: 0, runtime_exit_signal: 'SIGTERM', stderr: 'private' }),
    ).toMatchObject({ runtime_exit_code: 0, runtime_exit_signal: 'SIGTERM' });
    for (const value of [-1, 0x1_0000_0000, 1.5, Infinity, '7', null, 'private']) {
      const result = sanitize({
        runtime_exit_code: value,
        runtime_exit_signal: 'private',
        stderr: 'private',
      });
      expect(result).not.toHaveProperty('runtime_exit_code');
      expect(result).not.toHaveProperty('runtime_exit_signal');
      expect(JSON.stringify(result)).not.toContain('private');
    }
    for (const input of [{ outcome: 'completed' }, { failure_category: 'other' }]) {
      const result = sanitize({ ...input, runtime_exit_code: 7, runtime_exit_signal: 'SIGTERM' });
      expect(result).not.toHaveProperty('runtime_exit_code');
      expect(result).not.toHaveProperty('runtime_exit_signal');
    }
  });
  it('replaces untrusted native error labels with the closed failure vocabulary', () => {
    const event = sanitizeEvent({
      event: '$ai_trace',
      properties: {
        ...properties,
        outcome: 'failed',
        failure_category: '/private/error',
        $ai_error: 'private stderr',
      },
    });
    expect(event?.properties.failure_category).toBe('other');
    expect(event?.properties.$ai_error).toBe('other');
    expect(JSON.stringify(event)).not.toContain('private');
  });
  it('accepts reviewed native traces while removing SDK and content injection', () => {
    const event = sanitizeEvent({
      event: '$ai_trace',
      properties: {
        ...properties,
        distinct_id: 'anonymous-sdk-id',
        $current_url: 'private route',
        $ai_input_state: { prompt: 'Private question' },
        $ai_output_state: 'Private answer',
        $set: { email: 'private@example.invalid' },
        run_id: 'private run',
      },
    });
    expect(event?.properties).toEqual({
      ...properties,
      $ai_trace_name: 'chat_turn',
      observation_level: 'runtime_boundary',
      $ai_is_error: false,
      distinct_id: 'anonymous-sdk-id',
      $process_person_profile: false,
      $geoip_disable: true,
    });
  });
  it('rejects AI diagnostics immediately when diagnostic consent is disabled', async () => {
    const sdk = {
      init: vi.fn(),
      capture: vi.fn(),
      opt_in_capturing: vi.fn(),
      opt_out_capturing: vi.fn(),
    };
    let consent = true;
    const client = createAnalytics(
      async () => sdk,
      () => true,
      () => consent,
    );
    await client.setEnabled(true, { token: 'phc_fixture', host: 'https://eu.i.posthog.com' });
    client.captureDiagnostic('$ai_trace', properties);
    expect(sdk.capture).toHaveBeenCalledOnce();
    consent = false;
    client.captureDiagnostic('$ai_trace', properties);
    expect(sdk.capture).toHaveBeenCalledOnce();
    expect(sanitizeEvent({ event: '$ai_trace', properties }, false)).toBeNull();
  });
  it('does not reinterpret unsupported generation metadata as a captured runtime span', () => {
    expect(
      sanitizeEvent({
        event: '$ai_generation',
        properties: { ...properties, $ai_input_tokens: 8 },
      }),
    ).toBeNull();
  });
});
