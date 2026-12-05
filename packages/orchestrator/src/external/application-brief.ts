import { adapters } from '@pitchcrew/adapters';
import { assertExtractedContext, runsWithStatus } from '@pitchcrew/board';
import {
  workflowSeat,
  type Card,
  type ChatMessage,
  type ChatRequest,
  type Role,
} from '@pitchcrew/core';
import { briefDecision } from '../crew/application-context/decision.ts';
import { confirmApplicationContext } from '../crew/application-context/confirmation.ts';
import { extractApplicationContext } from '../crew/application-context/extraction.ts';
import { enqueueBoardAction } from '../crew/queue/requests.ts';
import { findEntity } from '../crew/queue/queries.ts';
import type { CrewContext } from '../crew/types.ts';

export const externalBrief = (card: Card) => {
  const decision = briefDecision(card);
  return {
    applicationContext: card.applicationContext ?? null,
    briefDecision: decision && {
      decisionId: decision.decisionId,
      context: decision.input.context,
      authorizationMessage: decision.authorizationMessage,
    },
  };
};

export const fitStatus = (context: CrewContext, card: Card) => {
  const row = context.board.db
    .prepare(
      `SELECT request.json FROM entities request
       JOIN entities thread ON thread.kind='conversation'
         AND thread.id=json_extract(request.json,'$.threadId')
       WHERE request.kind='chat_request' AND json_extract(request.json,'$.boardAction')='fit'
         AND json_extract(thread.json,'$.cardId')=?
       ORDER BY request.rowid DESC LIMIT 1`,
    )
    .get(card.id) as { json: string } | undefined;
  const request: ChatRequest | undefined = row && JSON.parse(row.json);
  const delivery = request?.deliveries[0];
  return {
    score: card.fit,
    latestRequest:
      request && delivery ? { id: request.id, threadId: request.threadId, delivery } : null,
  };
};

export const prepareApplicationBrief = async (
  context: CrewContext,
  { cardId, roleId }: { cardId: string; roleId?: string },
) => {
  const card = context.board.get<Card>('card', cardId);
  try {
    assertExtractedContext(card);
  } catch {
    const existing = runsWithStatus(context.board, ['running']).find(
      (run) => run.cardId === cardId && run.purpose === 'source-extraction',
    );
    const run = existing ?? (roleId && (await extractApplicationContext(context, cardId, roleId)));
    if (!run)
      throw new Error(
        'Choose an enabled extraction agent and pass its roleId to prepare the brief.',
      );
    return { runId: run.id, threadId: run.threadId, applicationContext: null, briefDecision: null };
  }
  return { runId: null, ...externalBrief(card) };
};

export const confirmApplicationBrief = (
  context: CrewContext,
  {
    cardId,
    decisionId,
    authorized_by,
  }: { cardId: string; decisionId: string; authorized_by: string },
) => {
  const confirmed = context.board.db.transaction(() => {
    const card = context.board.get<Card>('card', cardId);
    const decision = briefDecision(card);
    if (!decision || decision.decisionId !== decisionId)
      throw new Error('This brief decision is no longer pending. Read the current job.');
    const receipt = findEntity<ChatRequest>(context, 'chat_request', authorized_by);
    const message = findEntity<ChatMessage>(context, 'message', authorized_by);
    if (
      receipt?.messageId !== authorized_by ||
      receipt.external ||
      receipt.deliveries.length ||
      receipt.content !== decision.authorizationMessage ||
      message?.from !== 'user' ||
      message.threadId !== receipt.threadId ||
      message.cardId !== cardId ||
      message.content !== decision.authorizationMessage
    )
      throw new Error(
        'The user must send the exact authorizationMessage in Pitchcrew chat for this job.',
      );
    return confirmApplicationContext(context.board, cardId, decision.input);
  })();

  let request: ChatRequest | null = null;
  let fitError: string | null = null;
  if (confirmed.state === 'lead' && confirmed.fit === null) {
    const scout = context.board
      .list<Role>('role')
      .find(
        (role) =>
          role.enabled &&
          !role.retiredAt &&
          workflowSeat(role) === 'scout' &&
          adapters[role.runtime]?.applicationIsolation &&
          context.runtimes.some((runtime) => runtime.id === role.runtime && runtime.available),
      );
    if (scout) {
      try {
        request = context.board.db.transaction(() =>
          enqueueBoardAction(context, { cardId, roleId: scout.id, action: 'fit' }, true),
        )();
      } catch (error) {
        fitError = error instanceof Error ? error.message : 'Could not queue fit evaluation.';
      }
    } else {
      fitError =
        'Fit needs an enabled Scout with an available runtime that supports isolated application work.';
    }
  }
  void context.drainConversationQueue();
  return { ...externalBrief(confirmed), request, fitError };
};

export const evaluateJobFit = (
  context: CrewContext,
  { cardId, roleId }: { cardId: string; roleId?: string },
) => {
  const card = context.board.get<Card>('card', cardId);
  if (card.state !== 'lead') throw new Error('Evaluate fit needs a job in Leads.');
  assertExtractedContext(card);
  const request =
    card.fit === null ? enqueueBoardAction(context, { cardId, roleId, action: 'fit' }, true) : null;
  if (request) void context.drainConversationQueue();
  return { request, fitStatus: fitStatus(context, card) };
};
