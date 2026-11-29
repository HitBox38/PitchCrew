import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type { Card, ChatContext, ChatResult, AgentTask, WorkQueue } from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
import { confirmFixtureJob } from '../../board/test/fixtures/application-context.ts';
import * as documents from '../src/quality/documents.ts';
import { cleanup, confirmFixtureApplication, setup, waitForSnapshot } from './helpers/daemon.ts';

let fixture: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  fixture = await setup();
  await fixture.daemon.service.saveProfile('profile.md', 'Built React interfaces.');
});
afterEach(() => vi.restoreAllMocks());
afterAll(cleanup);
it.each(['missing', 'unconfirmed', 'stale'] as const)(
  'holds a Reviewer follow-up with a %s brief, then launches after user confirmation',
  async (kind) => {
    const { daemon, request } = fixture;
    const board = daemon.service.board;
    const card = daemon.service.createCard({ company: 'Fixture', title: 'Engineer' });
    board.record(
      'card',
      { ...board.get<Card>('card', card.id), state: 'in_review', packet },
      'user',
      'Fixture packet',
    );
    if (kind !== 'missing') {
      const confirmed = confirmFixtureJob(board, card.id);
      board.record(
        'card',
        {
          ...board.get<Card>('card', card.id),
          ...(kind === 'stale'
            ? { description: 'Changed posting' }
            : {
                applicationContext: {
                  ...confirmed.applicationContext!,
                  confirmedAt: undefined,
                  confirmedRevision: undefined,
                },
              }),
        },
        'user',
        'Fixture prerequisite change',
      );
    }
    let parent: { context: ChatContext; complete: () => void } | undefined;
    vi.spyOn(adapters.demo, 'chat').mockImplementation(
      (context) =>
        new Promise<ChatResult>((resolve, reject) => {
          context.signal.addEventListener('abort', () => reject(new Error('Cancelled.')), {
            once: true,
          });
          parent = { context, complete: () => resolve({ reply: 'Queued review.' }) };
        }),
    );
    vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
      reports: [],
      errors: [],
      warnings: [],
      repairable: [],
    });
    const launches = vi.spyOn(adapters.demo, 'run').mockResolvedValue({
      role: 'reviewer',
      passed: false,
      feedback: ['Clarify the fictional project scope.'],
    });
    const thread = daemon.service.createConversation({
      title: 'Application',
      participants: ['scout'],
      cardId: card.id,
    });
    await request(`/conversations/${thread.id}/messages`, 'POST', { content: 'Coordinate review' });
    await vi.waitFor(() => expect(parent).toBeDefined());
    await daemon.service.agentCall(parent!.context.mcp.env.PITCHCREW_RUN_TOKEN, 'invoke', {
      roleId: 'reviewer',
      mode: 'workflow',
      content: 'Review the saved packet',
    });
    parent!.complete();
    const blocked = await waitForSnapshot(
      request,
      (s) =>
        s.queue?.queues.some(
          (q) => q.cardId === card.id && (q.state === 'blocked' || q.state === 'paused'),
        ) === true,
    );
    const queue = blocked.queue!.queues.find((q) => q.cardId === card.id)!;
    expect(queue.paused).toBe(false);
    expect(blocked.queue!.active).toBe(0);
    expect(queue.reason).toMatch(/brief/);
    const task = queue.tasks.find((task) => task.roleId === 'reviewer')!;
    expect(task).toMatchObject({ status: 'queued', error: queue.reason });
    expect(launches).not.toHaveBeenCalled();
    const separateReason = 'Add your Profile notes before starting the crew.';
    if (kind === 'unconfirmed') {
      const lane = board.get<WorkQueue>('work_queue', queue.id);
      board.record(
        'work_queue',
        { ...lane, reason: separateReason },
        'system',
        'Fixture request blocker',
      );
    }
    await confirmFixtureApplication(request, card.id);
    // The listening test daemon starts the production scheduler.
    await expect.poll(() => board.get<AgentTask>('task', task.id).status).toBe('completed');
    expect(launches).toHaveBeenCalledOnce();
    expect(board.get<AgentTask>('task', task.id).error).toBe('');
    expect(board.get<WorkQueue>('work_queue', queue.id).reason).toBe(
      kind === 'unconfirmed' ? separateReason : '',
    );
    expect(launches.mock.calls[0][0].purpose).toBe('application-review');
  },
);
