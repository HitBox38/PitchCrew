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

const exportPurpose =
  /(^|[.!?\n])\s*(?:before exporting|to export)(?:\s+(?:(?:the|this)\s+)?packet)?(?:\s*,\s*|\s+)/gi;
const approvalIdRequest =
  /(?:^|[.!?\n])\s*(?:(?:(?:can|could|would|will) you|i need you to)\s+)?(?:please\s+)?(?:paste|provide|share|send|give|tell me|what(?: is|['’]s)|which)\s+(?:(?:me|us|with|the|an?|this|that|current|matching|exact|existing|saved|(?:user-)?approved|packet(?:['’]s)?|export(?:['’]s)?)\s+)*["_]*(?:exportApprovalId|approval[\s_-]*(?:id|uuid))\b/i;
const exportIdNeeded =
  /^\s*i need (?:the )?(?:current )?(?:exportApprovalId|(?:packet )?export[\s_-]+approval[\s_-]+(?:id|uuid))(?: to (?:continue|proceed))?[.!?]?\s*$/i;

export const asksForExportApprovalId = (input: ExportQuestion): boolean => {
  if (
    input.options.length ||
    input.applicationRequirementId ||
    input.applicationContextRevision ||
    input.personalApplicationAnswer ||
    input.profileEditConfirmation
  )
    return false;
  const question = input.question.replace(/[`*]/g, '');
  const request = question.replace(exportPurpose, '$1');
  return (
    (approvalIdRequest.test(request) || exportIdNeeded.test(request)) &&
    !/\b(?:browser|click|dialog|final (?:action|submission))[\s_-]+approval[\s_-]*(?:id|uuid)\b/i.test(
      question,
    ) &&
    (/\b(?:exportApprovalId|export[\s_-]+approval[\s_-]+(?:id|uuid))\b/i.test(question) ||
      !/\b(?:browser|click|dialog|final (?:action|submission))\b/i.test(question))
  );
};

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
      const content = [
        `Resume the unfinished steps of the earlier request. ${reason}`,
        'Read currentExportApproval from pitchcrew_get_card. Reuse the packet when it is already exported. Before browser actions, inspect the current page and check saved submission attempts. Continue from the observed state, skip work that is already complete, and never repeat a confirmed or uncertain submission.',
        ...(question.continuationNotes ? [`Saved progress: ${question.continuationNotes}`] : []),
        `Earlier request: ${original.content}`,
      ].join('\n');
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
