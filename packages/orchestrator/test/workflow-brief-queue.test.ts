import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type { Card, ChatContext, ChatResult, AgentTask } from '@pitchcrew/core';
import { packet } from '../../board/test/fixtures/packet.ts';
import { confirmFixtureJob } from '../../board/test/fixtures/application-context.ts';
import type { CrewContext } from '../src/crew/types.ts';
import { cleanup, setup, waitForSnapshot } from './helpers/daemon.ts';

afterEach(cleanup);
it.each(['missing', 'unconfirmed', 'stale'] as const)(
  'holds a Reviewer follow-up with a %s brief, then launches after user confirmation',
  async (kind) => {
    const { daemon, request } = await setup();
    await daemon.service.saveProfile('profile.md', 'Built React interfaces.');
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
        new Promise<ChatResult>((resolve) => {
          parent = { context, complete: () => resolve({ reply: 'Queued review.' }) };
        }),
    );
    const launches = vi.spyOn(adapters.demo, 'run');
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
    expect(board.list<AgentTask>('task')[0].status).toBe('queued');
    expect(launches).not.toHaveBeenCalled();
    const current = board.get<Card>('card', card.id);
    board.updateCard(
      card.id,
      { applicationContext: undefined },
      'user',
      'Prepare fixture confirmation',
    );
    confirmFixtureJob(board, current.id);
    await (daemon.service as unknown as { context: CrewContext }).context.drainTasks();
    await vi.waitFor(() => expect(launches).toHaveBeenCalledOnce());
    expect(launches.mock.calls[0][0].purpose).toBe('application-review');
  },
);
