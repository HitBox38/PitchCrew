import { adapters } from '@pitchcrew/adapters';
import type { Card, ChatRequest, Run, TelemetryBatch } from '@pitchcrew/core';
import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, confirmFixtureApplication, setup } from './helpers/daemon.ts';

afterEach(cleanup);

it('counts the first Board dispatch when an accepted request waits, is reused, and is retried', async () => {
  const { daemon, request } = await setup(false, {
    analytics: { token: 'phc_fixture', host: 'https://analytics.example.invalid' },
  });
  const baseline = (await request<TelemetryBatch>('/telemetry/funnel')).result;
  const observations = async () =>
    (await request<TelemetryBatch>(`/telemetry/funnel?after=${baseline.cursor}`)).result
      .observations;
  expect(baseline.enabled).toBe(true);
  await daemon.service.saveProfile(
    'profile.md',
    '# Example Candidate\n\n- Built React interfaces.\n',
  );
  const { result: card } = await request<Card>('/cards', 'POST', {
    company: 'Fictional Funnel',
    title: 'React Engineer',
    description: 'Build React interfaces.',
  });
  await confirmFixtureApplication(request, card.id);

  const limit = { runtime: 'demo', resetAt: null, detail: 'Fictional quota hold' } as const;
  const launch = vi.spyOn(adapters.demo, 'run').mockRejectedValueOnce(new RuntimeLimitError(limit));
  const runtime = daemon.service.runtimes.find((entry) => entry.id === 'demo')!;
  runtime.checking = true;
  runtime.available = false;
  const input = { cardId: card.id, action: 'fit' };
  const accepted = await request<ChatRequest>('/queue/actions', 'POST', input);
  const duplicate = await request<ChatRequest>('/queue/actions', 'POST', input);
  expect(accepted.response.status).toBe(202);
  expect(duplicate.response.status).toBe(202);
  expect(duplicate.result.id).toBe(accepted.result.id);
  expect(duplicate.response.headers.get('x-pitchcrew-action-reused')).toBe('1');
  const lane = () => daemon.service.queue().queues.find((queue) => queue.id === `job:${card.id}`);
  await daemon.service.runtimeMaintenance.context().drainConversationQueue();
  expect(launch).not.toHaveBeenCalled();
  expect(await observations()).toEqual([]);

  // The startup check has now found the Scout CLI. Dispatch the saved request.
  delete runtime.checking;
  runtime.available = true;
  await daemon.service.runtimeMaintenance.context().drainConversationQueue();
  await vi.waitFor(() => expect(lane()).toMatchObject({ pauseKind: 'limit' }), { timeout: 5000 });
  expect(launch).toHaveBeenCalledTimes(1);
  expect(await observations()).toEqual([
    {
      event: 'workflow_started',
      sequence: baseline.cursor + 1,
      properties: { observed_at_ms: expect.any(Number) },
    },
  ]);

  expect((await request('/runtimes/demo/limit/clear', 'POST', {})).response.status).toBe(200);
  await vi.waitFor(
    () => expect(daemon.service.board.get<Card>('card', card.id).fit).not.toBeNull(),
    { timeout: 5000 },
  );
  expect(launch).toHaveBeenCalledTimes(2);
  expect(
    daemon.service.board.list<Run>('run').filter((r) => r.requestId === accepted.result.id),
  ).toHaveLength(2);
  // The quota hold never reached an agent. Only the successful retry reports skill delivery.
  await vi.waitFor(async () => {
    expect(await observations()).toMatchObject([
      { event: 'workflow_started', sequence: baseline.cursor + 1 },
      {
        event: 'agent_skill_usage',
        sequence: baseline.cursor + 2,
        properties: { agent: 'scout', assigned_count: 0, delivered_count: 0 },
      },
    ]);
  });
});
