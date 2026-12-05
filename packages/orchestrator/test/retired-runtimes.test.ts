import { afterEach, expect, test } from 'vitest';
import type { AgentTask, ChatRequest, Conversation, Role, RuntimeId } from '@pitchcrew/core';
import { requestProblem } from '../src/crew/queue/requests.ts';
import type { CrewContext } from '../src/crew/types.ts';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(cleanup);

test('surfaces clear retired-runtime errors for saved roles, conversation overrides, reasoning overrides and queued work', async () => {
  const { daemon } = await setup();
  const service = daemon.service;
  const scout = service.board.get<Role>('role', 'scout');
  const retiredRole = {
    ...scout,
    runtime: 'gemini-cli' as unknown as RuntimeId,
    model: 'pro',
    enabled: true,
  };
  service.board.record('role', retiredRole, 'user', 'Legacy Gemini role');

  const card = service.board.createCard({
    company: 'Retired Runtime Fixture',
    title: 'Engineer',
    url: '',
    description: '',
    location: '',
    salary: '',
    tags: [],
  });

  // Direct workflow run fails with a clear retirement error instead of "not installed".
  await expect(service.startRun(card.id, 'scout')).rejects.toThrow(/Gemini CLI has been retired/);

  // Direct chat run and chat reasoning override fail cleanly without throwing TypeError.
  await expect(service.sendChat('scout', { content: 'Hello', threadId: 'scout' })).rejects.toThrow(
    /Gemini CLI has been retired/,
  );
  await expect(
    service.sendChat('scout', { content: 'Hello', threadId: 'scout', reasoning: 'high' }),
  ).rejects.toThrow(/Gemini CLI has been retired/);

  // runtimeModels rejects retired IDs cleanly instead of crashing on undefined adapters.
  await expect(service.runtimeModels('cursor-agent' as unknown as RuntimeId)).rejects.toThrow(
    /Cursor Agent has been retired/,
  );

  // Conversation override pointing to retired cursor-agent surfaces the retirement error too.
  const writer = service.board.get<Role>('role', 'writer');
  const writerThread = service.board.get<Conversation>('conversation', writer.id);
  service.board.record(
    'conversation',
    {
      ...writerThread,
      configurations: {
        ...writerThread.configurations,
        [writer.id]: { runtime: 'cursor-agent' as unknown as RuntimeId, model: 'composer-2.5' },
      },
    },
    'user',
    'Legacy Cursor conversation override',
  );
  await expect(
    service.sendChat('writer', { content: 'Hello', threadId: 'writer', reasoning: 'high' }),
  ).rejects.toThrow(/Cursor Agent has been retired/);

  // Queued ChatRequest surfaces the retirement message in requestProblem.
  const queuedRequest: ChatRequest = {
    id: '11111111-1111-4111-8111-111111111111',
    threadId: 'scout',
    messageId: '22222222-2222-4222-8222-222222222222',
    content: 'Check fit',
    attachments: [],
    mode: 'chat',
    createdAt: new Date().toISOString(),
    order: 1,
    deliveries: [{ roleId: 'scout', status: 'queued', runId: null, error: '' }],
  };
  const crewContext = (service as unknown as { context: CrewContext }).context;
  expect(await requestProblem(crewContext, queuedRequest)).toMatch(/Gemini CLI has been retired/);

  // Queued follow-up task records the retirement error instead of sitting silently.
  const parentRun = {
    id: '33333333-3333-4333-8333-333333333333',
    cardId: null,
    roleId: 'writer',
    runtime: 'demo' as const,
    mode: 'chat' as const,
    threadId: 'scout',
    status: 'completed' as const,
    message: 'Done',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  };
  service.board.record('run', parentRun, 'writer', 'Completed parent run');
  const task: AgentTask = {
    id: '44444444-4444-4444-8444-444444444444',
    rootRunId: parentRun.id,
    parentRunId: parentRun.id,
    roleId: 'scout',
    cardId: null,
    threadId: 'scout',
    mode: 'chat',
    trigger: 'message',
    content: 'Follow up',
    status: 'queued',
    runId: null,
    error: '',
    createdAt: new Date().toISOString(),
  };
  service.board.record('task', task, 'writer', 'Queued follow-up');
  await crewContext.drainTasks();
  const updated = service.board.get<AgentTask>('task', task.id);
  expect(updated.error).toMatch(/Gemini CLI has been retired/);
});
