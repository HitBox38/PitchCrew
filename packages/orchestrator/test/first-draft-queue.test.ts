import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type { AgentTask, Card, ChatContext, ChatRequest, ExtractedJob, Run } from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
import * as documents from '../src/quality/documents.ts';
import { cleanup, confirmFixtureApplication, setup, waitForSnapshot } from './helpers/daemon.ts';

let env: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  env = await setup();
  await env.daemon.service.saveProfile('profile.md', 'Built React interfaces.');
});
afterEach(() => vi.restoreAllMocks());
afterAll(cleanup);

const brief: ExtractedJob = {
  brief: {
    companyContext: 'Fixture employer',
    responsibilities: ['Build interfaces'],
    qualifications: [],
    constraints: [],
  },
  requirements: [],
  flagged: [],
};

it.each(['board draft', 'Writer follow-up'] as const)(
  'prepares the brief for a new lead’s %s and waits for confirmation and shortlisting',
  async (kind) => {
    const { daemon, request } = env;
    const board = daemon.service.board;
    const card = daemon.service.createCard({
      company: 'Fixture employer',
      title: 'Engineer',
      description: 'Build interfaces using the fictional source posting.',
      ...(kind === 'Writer follow-up' ? { url: 'https://example.com/apply' } : {}),
    });
    vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
      reports: [],
      errors: [],
      warnings: [],
      repairable: [],
    });
    const launchDraft = vi
      .spyOn(adapters.demo, 'run')
      .mockResolvedValue({ role: 'writer', packet });
    let parent: { context: ChatContext; finish: () => void } | undefined;
    const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
      if (context.purpose === 'source-extraction') return { reply: JSON.stringify(brief) };
      return new Promise((resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(new Error('Cancelled.')), {
          once: true,
        });
        parent = { context, finish: () => resolve({ reply: 'Queued a first draft.' }) };
      });
    });
    let actionId: string;
    if (kind === 'board draft') {
      const queued = await request<ChatRequest>('/queue/actions', 'POST', {
        cardId: card.id,
        action: 'draft',
      });
      expect(queued.response.ok).toBe(true);
      actionId = queued.result.id;
    } else {
      const thread = daemon.service.createConversation({
        title: 'Application coordination',
        participants: ['scout'],
        cardId: card.id,
      });
      await request(`/conversations/${thread.id}/messages`, 'POST', {
        content: 'Coordinate a first draft.',
      });
      await vi.waitFor(() => expect(parent).toBeDefined());
      const invoked = (await daemon.service.agentCall(
        parent!.context.mcp.env.PITCHCREW_RUN_TOKEN,
        'invoke',
        {
          roleId: 'writer',
          mode: 'workflow',
          content: 'Draft this new application.',
        },
      )) as { task: AgentTask };
      actionId = invoked.task.id;
      parent!.finish();
    }
    const held = await waitForSnapshot(
      request,
      (snapshot) =>
        snapshot.runs.some(
          (run) =>
            run.cardId === card.id &&
            run.purpose === 'source-extraction' &&
            run.status === 'completed',
        ) &&
        snapshot.queue?.queues.some(
          (queue) => queue.cardId === card.id && queue.state === 'blocked',
        ) === true,
    );
    const lane = held.queue!.queues.find((queue) => queue.cardId === card.id)!;
    expect(lane.paused).toBe(false);
    expect(lane.reason).toMatch(/brief|shortlist|form/i);
    const current = board.get<Card>('card', card.id);
    expect(current.state).toBe('lead');
    expect(current.applicationContext).toMatchObject(brief);
    expect(current.applicationContext?.confirmedAt).toBeUndefined();
    const extractions = chat.mock.calls
      .map(([context]) => context)
      .filter((context) => context.purpose === 'source-extraction');
    expect(extractions).toHaveLength(1);
    expect(extractions[0]).toMatchObject({ profile: [], messages: [], skills: [], card: null });
    expect(launchDraft).not.toHaveBeenCalled();
    await request(`/cards/${card.id}/move`, 'POST', { state: 'shortlisted' });
    await waitForSnapshot(
      request,
      (snapshot) =>
        snapshot.queue?.queues.some(
          (queue) => queue.cardId === card.id && /confirm|inspect/i.test(queue.reason),
        ) === true,
    );
    expect(launchDraft).not.toHaveBeenCalled();
    await confirmFixtureApplication(request, card.id);
    const result = await waitForSnapshot(request, (snapshot) =>
      snapshot.runs.some(
        (run) =>
          run.cardId === card.id &&
          run.purpose === 'application-draft' &&
          run.status === 'completed',
      ),
    );
    const draft = result.runs.find(
      (run) => run.cardId === card.id && run.purpose === 'application-draft',
    )!;
    expect(kind === 'board draft' ? draft.requestId : draft.taskId).toBe(actionId);
    expect(launchDraft).toHaveBeenCalledOnce();
    expect(
      chat.mock.calls.filter(([context]) => context.purpose === 'source-extraction'),
    ).toHaveLength(1);
  },
);

it('keeps a real extraction failure for explicit Retry without retrying the draft automatically', async () => {
  const { daemon, request } = env;
  const extract = vi
    .spyOn(adapters.demo, 'chat')
    .mockRejectedValueOnce(new Error('Fixture extractor unavailable.'))
    .mockResolvedValue({ reply: JSON.stringify(brief) });
  const card = daemon.service.createCard({ company: 'Fixture retry', title: 'Engineer' });
  const queued = await request<ChatRequest>('/queue/actions', 'POST', {
    cardId: card.id,
    action: 'draft',
  });
  expect(queued.response.ok).toBe(true);
  const failed = await waitForSnapshot(
    request,
    (snapshot) =>
      snapshot.queue?.queues.some(
        (lane) => lane.cardId === card.id && lane.pauseKind === 'failed',
      ) === true,
  );
  expect(failed.queue!.queues.find((lane) => lane.cardId === card.id)?.reason).toContain(
    'Fixture extractor unavailable.',
  );
  await daemon.service.tickRoutines();
  expect(extract).toHaveBeenCalledOnce();
  expect(
    daemon.service.board.get<ChatRequest>('chat_request', queued.result.id).deliveries[0].status,
  ).toBe('failed');
  const retried = await request(`/chat-requests/${queued.result.id}`, 'PUT', { action: 'resume' });
  expect(retried.response.ok).toBe(true);
  const recovered = await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some(
      (run) =>
        run.cardId === card.id && run.purpose === 'source-extraction' && run.status === 'completed',
    ),
  );
  expect(
    recovered.runs.filter((run: Run) => run.cardId === card.id).map((run) => run.purpose),
  ).toEqual(['source-extraction', 'source-extraction']);
  expect(extract).toHaveBeenCalledTimes(2);
});
