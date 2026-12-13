import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import {
  chatResultSchema,
  type Conversation,
  type ChatMessage,
  type ChatRequest,
  type Role,
} from '@pitchcrew/core';
import { setup, cleanup } from './helpers/daemon.ts';
import { heldTurns } from './helpers/held-turns.ts';

afterEach(cleanup);

const nextStep = {
  title: 'Choose writing samples',
  participants: ['writer', 'reviewer'],
  brief: 'Compare the accessibility case study with the scheduling project.',
};

const prepare = async () => {
  const {
    request,
    daemon: { service },
  } = await setup();
  const card = service.createCard({
    company: 'Fictional Studio',
    title: 'Designer',
    description: 'Build accessible scheduling software for small teams.',
    url: 'https://example.com/jobs/1',
  });
  const source = service.createConversation({
    title: 'Assess fit',
    cardId: card.id,
    participants: ['scout'],
  });
  const sibling = service.createConversation({
    title: 'Interview prep',
    cardId: card.id,
    participants: ['writer'],
  });
  const chat = vi.spyOn(adapters.demo, 'chat').mockResolvedValue({
    reply: 'Your work fits the role.',
    nextStep,
  });
  const { result: sent, response } = await request<ChatRequest>(
    '/conversations/' + source.id + '/messages',
    'POST',
    { content: 'Evaluate my fit.', allowNextStep: true },
  );
  expect(response.status).toBe(202);
  const read = () => service.board.get<Conversation>('conversation', source.id);
  await vi.waitFor(() =>
    expect(service.board.get<ChatRequest>('chat_request', sent.id).deliveries[0].status).toBe(
      'completed',
    ),
  );
  expect(read().nextStep).toMatchObject(nextStep);
  const accept = (data: unknown = { messageId: read().nextStep?.messageId }) =>
    request<Conversation>('/conversations/' + source.id + '/next-step', 'POST', data);
  return { service, read, accept, source, sibling, card, request, chat };
};

it('omits the prompt and ignores unsolicited suggestions for classic chat on the same job', async () => {
  const { service, source, read, chat, request } = await prepare();
  expect(chat.mock.calls[0]![0].nextStepAgents?.length).toBeGreaterThan(0);
  const { result } = await request<ChatRequest>(
    '/conversations/' + source.id + '/messages',
    'POST',
    {
      content: 'Tell me more about the role.',
    },
  );
  await vi.waitFor(() =>
    expect(service.board.get<ChatRequest>('chat_request', result.id).deliveries[0].status).toBe(
      'completed',
    ),
  );
  expect(chat.mock.calls[1]![0].nextStepAgents).toBeUndefined();
  expect(read().nextStep).toBeUndefined();
});

it('starts the team once on concurrent clicks and settles only its source', async () => {
  const { service, read, accept, sibling, card, chat } = await prepare();
  const board = service.board;
  const receipt = { messageId: read().nextStep!.messageId };
  expect(read().archived).toBe(false);
  const [a, b] = await Promise.all([accept(receipt), accept(receipt)]);
  expect(a.response.ok).toBe(true);
  expect(b.result.id).toBe(a.result.id);
  expect(a.result).toMatchObject({
    title: nextStep.title,
    kind: 'group',
    participants: nextStep.participants,
    leadId: 'writer',
    cardId: card.id,
    archived: false,
  });
  expect(board.list<Conversation>('conversation').filter((c) => c.cardId === card.id)).toHaveLength(
    3,
  );
  expect(read().archived).toBe(true);
  expect(read().nextStep).toBeUndefined();
  expect(board.get('conversation', sibling.id)).toEqual(sibling);
  expect(board.get('card', card.id)).toEqual(card);
  const queued = () =>
    board.list<ChatRequest>('chat_request').filter((r) => r.threadId === a.result.id);
  await vi.waitFor(() =>
    expect(queued()).toMatchObject([
      {
        deliveries: [
          { roleId: 'writer', status: 'completed' },
          { roleId: 'reviewer', status: 'completed' },
        ],
      },
    ]),
  );
  expect(chat).toHaveBeenCalledTimes(3);
  const messages = board.list<ChatMessage>('message').filter((m) => m.threadId === a.result.id);
  expect(messages[0]).toMatchObject({
    id: queued()[0]!.messageId,
    from: 'scout',
    content: nextStep.brief,
  });
  expect(messages.some((m) => m.from === 'user')).toBe(false);
  expect((await accept(receipt)).result.id).toBe(a.result.id);
  expect(queued()).toHaveLength(1);
});

it.each([false, true])(
  'shares only the handoff with the next team and keeps one proposal (competing suggestions %s)',
  async (competing) => {
    const { accept, chat, service } = await prepare();
    expect(chat).toHaveBeenCalledTimes(1);
    const followUp = { ...nextStep, title: 'Rehearse the interview', participants: ['reviewer'] };
    if (competing) {
      chat.mockImplementation(async ({ role }) => ({
        reply: 'Use the accessibility project.',
        nextStep: role.id === 'writer' ? followUp : { ...followUp, title: 'Another suggestion' },
      }));
    } else {
      chat.mockResolvedValueOnce({ reply: 'Use the accessibility project.', nextStep: followUp });
      chat.mockResolvedValue({ reply: 'I agree with the case study.' });
    }
    const { result: next } = await accept();
    await vi.waitFor(() =>
      expect(
        service.board
          .list<ChatRequest>('chat_request')
          .find((r) => r.threadId === next.id)
          ?.deliveries.map((d) => d.status),
      ).toEqual(['completed', 'completed']),
    );
    const turns = chat.mock.calls.slice(1).map(([turn]) => turn);
    expect(turns.map((turn) => turn.role.id).sort()).toEqual(['reviewer', 'writer']);
    for (const turn of turns) {
      expect(turn.fromHandoff).toBe(true);
      expect(turn.request).toBe(nextStep.title);
      expect(turn.messages[0]).toMatchObject({
        threadId: next.id,
        from: 'scout',
        content: nextStep.brief,
      });
      expect(turn.messages.every((m) => m.threadId === next.id)).toBe(true);
    }
    expect(service.board.get<Conversation>('conversation', next.id).nextStep).toMatchObject({
      ...followUp,
      roleId: competing ? 'writer' : turns[0]!.role.id,
    });
  },
);

it('rejects a handoff note as evidence of a user writing correction', async () => {
  const { service, accept, chat } = await prepare();
  chat.mockRestore();
  const turns = heldTurns();
  await accept();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  const writer = turns.find((turn) => turn.context.role.id === 'writer')!;
  try {
    await expect(
      service.agentCall(writer.token, 'quality', {
        input: {
          action: 'writing_correct',
          messageId: writer.context.messages[0]!.id,
          quote: nextStep.brief,
          preference: 'Lead with the accessibility case study.',
          scope: 'resume',
          writerId: 'writer',
        },
      }),
    ).rejects.toThrow('Use a user message in the current conversation.');
    expect(service.board.list('writing_correction')).toHaveLength(0);
  } finally {
    for (const turn of turns) turn.complete();
  }
});

it('honours a paused job and starts the original handoff automatically on resume', async () => {
  const { request, service, card, accept, chat } = await prepare();
  const queue = '/queue/' + encodeURIComponent('job:' + card.id);
  expect((await request(queue, 'PUT', { action: 'pause' })).response.ok).toBe(true);
  const { result: next } = await accept();
  const pending = service.board
    .list<ChatRequest>('chat_request')
    .find((r) => r.threadId === next.id)!;
  expect(pending.deliveries.map((d) => d.status)).toEqual(['queued', 'queued']);
  const edit = await request('/chat-requests/' + pending.id, 'PUT', {
    action: 'edit',
    content: 'Replace the agent note',
  });
  expect(edit.response.ok).toBe(false);
  expect(chat).toHaveBeenCalledTimes(1);
  expect((await request(queue, 'PUT', { action: 'resume' })).response.ok).toBe(true);
  await vi.waitFor(() =>
    expect(
      service.board.get<ChatRequest>('chat_request', pending.id).deliveries.map((d) => d.status),
    ).toEqual(['completed', 'completed']),
  );
  expect(chat).toHaveBeenCalledTimes(3);
  expect(chat.mock.calls[1]![0].messages[0]?.content).toBe(nextStep.brief);
});

it('rejects tampering, disabled recipients and a proposal superseded by another message', async () => {
  const { service, source, read, accept, card } = await prepare();
  const receipt = { messageId: read().nextStep!.messageId };
  expect((await accept({ ...receipt, participants: ['scout'] })).response.ok).toBe(false);
  const writer = service.board.get<Role>('role', 'writer');
  service.board.record('role', { ...writer, enabled: false }, 'user', 'Disabled for the test');
  expect((await accept()).response.ok).toBe(false);
  expect(read().nextStep).toMatchObject(receipt);
  service.board.record('role', writer, 'user', 'Enabled for the test');
  service.addMessage(source.id, 'user', 'scout', 'Hold off on the next step.', card.id, null);
  expect(read().nextStep).toBeUndefined();
  expect((await accept(receipt)).response.ok).toBe(false);
  expect(read().archived).toBe(false);
  expect(
    service.board.list<Conversation>('conversation').filter((c) => c.cardId === card.id),
  ).toHaveLength(2);
});

it('rolls back the new conversation and note when settling fails, then accepts one retry', async () => {
  const { service, read, accept, source, chat } = await prepare();
  const { board } = service;
  const before = board.events().length;
  board.db.exec(`CREATE TEMP TRIGGER refuse_settle BEFORE INSERT ON events
     WHEN json_extract(new.json,'$.kind')='conversation' AND json_extract(new.json,'$.data.archived')=1
     BEGIN SELECT RAISE(ABORT,'Simulated write error'); END`);
  try {
    expect((await accept()).response.ok).toBe(false);
    expect(board.events()).toHaveLength(before);
    expect(board.list<ChatRequest>('chat_request')).toHaveLength(1);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(read().archived).toBe(false);
    expect(read().nextStep).toMatchObject(nextStep);
    expect(
      board.list<Conversation>('conversation').some((c) => c.handoff?.threadId === source.id),
    ).toBe(false);
  } finally {
    board.db.exec('DROP TRIGGER refuse_settle');
  }
  expect((await accept()).response.ok).toBe(true);
  await vi.waitFor(() => expect(chat).toHaveBeenCalledTimes(3));
});

it('keeps valid replies while ignoring malformed suggestions and embedded instructions', () => {
  for (const invalid of [
    { participants: [] },
    { title: '' },
    { brief: 'x'.repeat(1601) },
    { cardId: 'elsewhere' },
    { browserMode: 'full' },
  ]) {
    const parsed = chatResultSchema.parse({
      reply: 'Review complete.',
      nextStep: { ...nextStep, ...invalid },
    });
    expect(parsed.reply).toBe('Review complete.');
    expect(parsed.nextStep).toBeUndefined();
  }
});
