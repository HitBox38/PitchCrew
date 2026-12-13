import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  ChatMessage,
  ChatResult,
  Conversation,
  Role,
  Run,
  ChatRequest,
  Card,
} from '@pitchcrew/core';
import type { CrewContext } from './types.ts';
import { conversation, createConversation } from './conversations.ts';
import { publishAccepted } from './conversation-queue.ts';
import { nextRequestOrder, saveRequest } from './queue/state.ts';
import { activeRuns, findEntity, tasksWithStatus, unsettledChatRequests } from './queue/queries.ts';

const eligible = (thread: Conversation) =>
  thread.cardId &&
  !thread.deletedAt &&
  !thread.archived &&
  (thread.kind === 'direct' || thread.kind === 'group');

export const stepAgents = (context: CrewContext, thread?: Conversation) => {
  if (!thread || !eligible(thread)) return;
  return context.board
    .list<Role>('role')
    .filter((role) => role.enabled && !role.retiredAt)
    .map(({ id, name }) => ({ id, name }));
};

// A group turn can produce several replies. Only a reply to the very same
// request can preserve an earlier suggestion. New user input always clears it.
export const retainedStep = (context: CrewContext, source: Conversation, message: ChatMessage) => {
  const step = source.nextStep;
  if (!step?.requestId || !message.runId || !source.participants.includes(message.from)) return;
  const run = findEntity<Run>(context, 'run', message.runId);
  if (run?.requestId === step.requestId) return step;
};

export const proposeStep = (
  context: CrewContext,
  reply: ChatMessage,
  step: NonNullable<ChatResult['nextStep']>,
  agents: Pick<Role, 'id'>[],
  request?: ChatRequest,
) => {
  if (!step.participants.every((id) => agents.some((agent) => agent.id === id))) return;
  const source = conversation(context, reply.threadId);
  if (
    !eligible(source) ||
    source.cardId !== reply.cardId ||
    !source.participants.includes(reply.from)
  )
    return;
  // A newer user message supersedes the turn, including an agent-authored handoff.
  const trigger = request?.messageId ?? reply.id;
  const last = context.board.db
    .prepare(
      `SELECT id FROM entities WHERE kind='message' AND json_extract(json,'$.threadId')=?
       AND (id=? OR json_extract(json,'$.from')='user') ORDER BY rowid DESC LIMIT 1`,
    )
    .get(source.id, trigger) as { id: string } | undefined;
  if (last?.id !== trigger) return;
  // Keep one suggestion per group turn. Prefer the lead, then participant order.
  if (source.nextStep && request && source.nextStep.requestId === request.id) {
    const priority = (id: string) => (id === source.leadId ? -1 : source.participants.indexOf(id));
    if (priority(source.nextStep.roleId) <= priority(reply.from)) return;
  }
  context.board.record(
    'conversation',
    {
      ...source,
      nextStep: { ...step, messageId: reply.id, roleId: reply.from, requestId: request?.id },
    },
    reply.from,
    'Suggested the next thread',
  );
};

const acceptInput = z.object({ messageId: z.uuid() }).strict();

/** Only the local user route can start a proposed step. Keep the agent's note as
 * context, never parse it as user text, recipient mentions or an approval. */
export const acceptStep = (context: CrewContext, id: string, data: unknown) => {
  const { messageId } = acceptInput.parse(data);
  const { board } = context;
  let created = false;
  const result = board.db.transaction(() => {
    const source = conversation(context, id);
    const prior = board
      .list<Conversation>('conversation')
      .find((thread) => thread.handoff?.threadId === id && thread.handoff.messageId === messageId);
    if (prior) {
      if (prior.deletedAt) throw new Error('The next thread was deleted.');
      return prior;
    }
    const step = source.nextStep;
    const card = findEntity<Card>(context, 'card', source.cardId ?? undefined);
    if (!step || step.messageId !== messageId || !eligible(source) || !card || card.deletedAt)
      throw new Error('This next step is no longer available.');
    if (
      activeRuns(context).some((run) => run.threadId === id) ||
      unsettledChatRequests(context).some((request) => request.threadId === id) ||
      tasksWithStatus(context, ['queued', 'running', 'waiting']).some(
        (task) => task.threadId === id,
      )
    )
      throw new Error('Finish the work in this thread first.');
    for (const roleId of step.participants) {
      const role = findEntity<Role>(context, 'role', roleId);
      if (!role?.enabled || role.retiredAt)
        throw new Error('A suggested agent is no longer enabled. Choose another thread.');
      if (!context.runtimes.some((r) => r.id === role.runtime && (r.available || r.checking)))
        throw new Error(
          `Set up the runtime for ${role.name} in Settings before starting this step.`,
        );
    }
    const next = createConversation(
      context,
      { title: step.title, participants: step.participants, cardId: card.id },
      'user',
      undefined,
      { handoff: { threadId: id, messageId } },
      false,
    );
    const note = context.addMessage(
      next.id,
      step.roleId,
      'user',
      step.brief,
      card.id,
      null,
      undefined,
      undefined,
      undefined,
      [],
      false,
    );
    saveRequest(
      context,
      {
        id: randomUUID(),
        threadId: next.id,
        messageId: note.id,
        fromHandoff: true,
        content: next.title,
        createdAt: note.createdAt,
        attachments: [],
        order: nextRequestOrder(context, 'queue'),
        deliveries: next.participants.map((roleId) => ({
          roleId,
          status: 'queued',
          runId: null,
          error: '',
        })),
      },
      false,
    );
    board.record(
      'conversation',
      { ...source, nextStep: undefined, archived: true, pinned: false },
      'user',
      'Settled the previous thread',
    );
    created = true;
    return conversation(context, next.id);
  })();
  if (created) publishAccepted(context);
  return result;
};
