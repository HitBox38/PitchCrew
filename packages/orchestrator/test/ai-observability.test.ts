import { confirmFixtureApplication } from './helpers/daemon.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type { Card, Run } from '@pitchcrew/core';
import { cleanup, finish, setup } from './helpers/daemon.ts';
import { beginAiRun } from '../src/telemetry/ai.ts';
import { sanitizeAiObservation } from '@pitchcrew/core/telemetry-ai';

const trace = 'b7cf24c4-2c2e-4fda-85d3-b4b45c6a1798';
const span = '482416cb-8624-4b9f-9637-ad0dc6884169';
afterEach(cleanup);

describe('AI runtime boundaries', () => {
  it.each(['workflow', 'chat'] as const)(
    'keeps safe exit details through the actual %s failure catch',
    async (mode) => {
      const { daemon, request } = await setup();
      const record = vi.spyOn(daemon.service.diagnostics!, 'record');
      const error = Object.assign(new Error('private provider stderr'), {
        code: 'PITCHCREW_RUNTIME_EXIT',
        exitCode: 7,
        signal: null,
      });
      let run: Run;
      if (mode === 'workflow') {
        await request('/profile', 'PUT', {
          name: 'profile.md',
          content: '# Fictional Candidate\nBuilt interfaces.',
        });
        const { result: card } = await request<Card>('/cards', 'POST', {
          company: 'Fixture',
          title: 'Engineer',
        });
        await confirmFixtureApplication(request, card.id);
        vi.spyOn(adapters.demo, 'run').mockRejectedValueOnce(error);
        run = (await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'scout' })).result;
      } else {
        vi.spyOn(adapters.demo, 'chat').mockRejectedValueOnce(error);
        run = (await request<Run>('/roles/scout/chat', 'POST', { content: 'Fixture' })).result;
      }
      await vi.waitFor(() =>
        expect(
          record.mock.calls.filter(([event]) =>
            ['$ai_trace', '$ai_span', 'operational_log'].includes(event),
          ),
        ).toHaveLength(3),
      );
      for (const [, properties] of record.mock.calls) {
        expect(properties).toMatchObject({
          failure_category: 'process_exit',
          runtime_exit_code: 7,
        });
        expect(properties).not.toHaveProperty('runtime_exit_signal');
      }
      expect(JSON.stringify(record.mock.calls)).not.toContain('private');
      expect(daemon.service.board.get<Run>('run', run.id)).toMatchObject({
        status: 'failed',
        message: error.message,
      });
    },
  );
  it('instruments actual workflow and chat launches without board IDs or private context', async () => {
    const { daemon, request } = await setup();
    const record = vi.spyOn(daemon.service.diagnostics!, 'record');
    await request('/profile', 'PUT', {
      name: 'profile.md',
      content: '# Private Candidate\nBuilt interfaces.',
    });
    const { result: card } = await request<Card>('/cards', 'POST', {
      company: 'Private Employer',
      title: 'Private Engineer',
      description: 'Private posting',
    });
    await confirmFixtureApplication(request, card.id);
    const { result: workflow } = await request<Run>(`/cards/${card.id}/run`, 'POST', {
      roleId: 'scout',
    });
    await finish(request, workflow.id);
    vi.spyOn(adapters.demo, 'chat').mockResolvedValueOnce({ reply: 'Private answer' });
    const { result: chat } = await request<Run>('/roles/scout/chat', 'POST', {
      content: 'Private prompt',
    });
    await finish(request, chat.id);
    await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(4));
    expect(record.mock.calls.map(([event, properties]) => [event, properties.mode])).toEqual([
      ['$ai_span', 'workflow'],
      ['$ai_trace', 'workflow'],
      ['$ai_span', 'chat'],
      ['$ai_trace', 'chat'],
    ]);
    const payload = JSON.stringify(record.mock.calls);
    for (const secret of ['Private', card.id, workflow.id, chat.id])
      expect(payload).not.toContain(secret);
    expect(payload).not.toContain('$ai_generation');
  });
  it('does not change execution when the diagnostics sink throws', async () => {
    const ai = beginAiRun(
      {
        record: () => {
          throw new Error('collector failure');
        },
      },
      'workflow',
    );
    expect(await ai.observe(async () => 42, new AbortController().signal)).toBe(42);
    expect(() => ai.finish('completed')).not.toThrow();
  });
});

describe('AI sanitizer', () => {
  const input = { $ai_trace_id: trace, mode: 'workflow', outcome: 'completed', $ai_latency: 7.5 };
  it('rebuilds all properties and replaces names with fixed labels', () => {
    const value = sanitizeAiObservation('$ai_trace', {
      ...input,
      $ai_trace_name: 'Private company',
      $ai_input: ['secret'],
      $ai_output_state: 'private',
      $ai_model: 'private',
      $ai_input_tokens: 8,
      run_id: trace,
      url: 'private',
      $ai_is_error: true,
    });
    expect(value).toEqual({
      ...input,
      $ai_trace_name: 'workflow_turn',
      observation_level: 'runtime_boundary',
      $ai_is_error: false,
    });
  });
  it.each([
    ['$ai_generation', input],
    ['$ai_trace', { ...input, mode: 'private role' }],
    ['$ai_trace', { ...input, outcome: 'private error' }],
    ['$ai_trace', { ...input, $ai_trace_id: 'board-run-secret' }],
    ['$ai_trace', { ...input, $ai_latency: Infinity }],
    ['$ai_trace', { ...input, $ai_latency: -1 }],
    ['$ai_span', { ...input, $ai_span_id: span, $ai_parent_id: span }],
  ])('rejects unknown event shapes and unbounded measurements %#', (event, properties) => {
    expect(
      sanitizeAiObservation(event as string, properties as Record<string, unknown>),
    ).toBeNull();
  });
});
