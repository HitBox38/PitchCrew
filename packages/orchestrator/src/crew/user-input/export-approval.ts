import { randomUUID } from 'node:crypto';
import { currentExportApproval, fixedRead } from '@pitchcrew/board';
import type { Card, ChatRequest, Conversation, Run, UserInputRequest } from '@pitchcrew/core';
import { findEntity } from '../queue/queries.ts';
import { ensureQueue } from '../queue/state.ts';
import type { CrewContext } from '../types.ts';
import { cancelUserQuestions } from './lifecycle.ts';

type ExportQuestion = Pick<
  UserInputRequest,
  | 'question'
  | 'options'
  | 'applicationRequirementId'
  | 'applicationContextRevision'
  | 'personalApplicationAnswer'
  | 'profileEditConfirmation'
>;

export const asksForExportApprovalId = (input: ExportQuestion): boolean =>
  !input.options.length &&
  !input.applicationRequirementId &&
  !input.applicationContextRevision &&
  !input.personalApplicationAnswer &&
  !input.profileEditConfirmation &&
  (/\b(?:export[\s_-]+approval[\s_-]+(?:id|uuid)|exportApprovalId|approval[\s_-]+id[\s_-]+for[\s_-]+(?:the[\s_-]+)?(?:packet[\s_-]+)?export)\b/i.test(
    input.question,
  ) ||
    (/\b(?:paste|provide|share|send|what is)\b[^.!?]*\bapproval[\s_-]*(?:id|uuid)\b/i.test(
      input.question,
    ) &&
      !/\b(?:browser|click|dialog|final (?:action|submission))\b/i.test(input.question)));

const pendingSubmitterQuestions = fixedRead(
  `SELECT json FROM entities WHERE kind='user_input' AND json_extract(json,'$.status')='pending'
     AND json_extract(json,'$.roleId')='submitter' AND json_extract(json,'$.cardId') IS NOT NULL`,
);

export const reconcileExportApprovalQuestions = (
  context: CrewContext,
  queued: readonly ChatRequest[],
): boolean => {
  let changed = false;
  for (const row of pendingSubmitterQuestions(context.board.db).all() as { json: string }[]) {
    const question = JSON.parse(row.json) as UserInputRequest;
    if (!asksForExportApprovalId(question)) continue;
    const run = findEntity<Run>(context, 'run', question.runId);
    const thread = findEntity<Conversation>(context, 'conversation', question.sourceThreadId);
    if (
      run?.status !== 'waiting' ||
      run.roleId !== question.roleId ||
      run.mode !== 'chat' ||
      run.taskId ||
      run.routineId ||
      !thread ||
      thread.deletedAt ||
      thread.cardId !== question.cardId ||
      !thread.participants.includes(run.roleId)
    )
      continue;
    const card = findEntity<Card>(context, 'card', question.cardId ?? undefined);
    if (!card || card.id !== run.cardId) continue;
    const approval = currentExportApproval(context.board, card);
    const followUp = queued.some(
      (request) =>
        request.threadId === thread.id &&
        request.createdAt >= question.createdAt &&
        request.mode !== 'workflow' &&
        !request.routine &&
        !request.summarize &&
        !request.boardAction &&
        !request.userInputId &&
        request.deliveries.some(
          (delivery) =>
            delivery.roleId === run.roleId && !delivery.runId && delivery.status === 'queued',
        ),
    );
    if (!followUp && !approval) continue;
    const original = findEntity<ChatRequest>(context, 'chat_request', run.requestId);
    if (original?.userInputId || original?.routine || original?.roundId) continue;
    const queue = ensureQueue(context, thread.id, run.rootRunId);
    if (queue.paused || (!followUp && !original)) continue;
    const reason = followUp
      ? 'A later message superseded the export approval ID question.'
      : 'The current job record supplies the export approval.';
    context.board.db.transaction(() => {
      cancelUserQuestions(
        context,
        (q) => q.id === question.id,
        reason,
        () => {},
        'system',
      );
      if (followUp || !original) return;
      const content = `Continue the earlier request using the current job record. ${reason} Read currentExportApproval from pitchcrew_get_card and recheck it before exporting or using the packet.\nEarlier request: ${original.content}`;
      const message = context.addMessage(
        thread.id,
        'system',
        run.roleId,
        reason,
        card.id,
        null,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
      );
      const request: ChatRequest = {
        id: randomUUID(),
        threadId: thread.id,
        messageId: message.id,
        content,
        attachments: original.attachments,
        references: original.references,
        createdAt: message.createdAt,
        order: original.order,
        deliveries: [{ roleId: run.roleId, status: 'queued', runId: null, error: '' }],
        rootRunId: run.rootRunId ?? original.id,
        ...(original.external ? { external: true } : {}),
      };
      context.board.record('chat_request', request, 'system', reason);
    })();
    changed = true;
  }
  return changed;
};
