import {
  approvalLifecycle,
  computerApprovalLifecycle,
  extractedJobSchema,
  missingPersonalAnswers,
  applicationFormIsCurrent,
  inspectedApplicationForm,
  type Card,
  type ApplicationContext,
  type ExtractedJob,
  type Approval,
  type ComputerApproval,
  type SubmissionAttempt,
} from '@pitchcrew/core';
import { latestInspectedFormAssessment } from '@pitchcrew/core/form-requirements';
import { createHash } from 'node:crypto';
import { digestPacket } from './helpers.ts';
import { runsWithStatus } from './runs.ts';
import type { BoardContext } from './types.ts';
export const jobSourceRevision = (card: Card) => {
  return digest([
    card.company,
    card.title,
    card.location,
    card.salary,
    card.url,
    card.description,
    card.sourceHtml ?? null,
  ]);
};
const applicationRevision = (sourceRevision: string, data: ExtractedJob) => {
  const parsed = extractedJobSchema.parse(data);
  const parts: unknown[] = [sourceRevision, parsed.brief, parsed.requirements, parsed.flagged];
  if (parsed.form) parts.push(parsed.form);
  return digest(parts);
};
export const assertExtractedContext = (card: Card): ApplicationContext => {
  const context = card.applicationContext;
  if (
    !context ||
    context.sourceRevision !== jobSourceRevision(card) ||
    applicationRevision(context.sourceRevision, {
      brief: context.brief,
      requirements: context.requirements,
      flagged: context.flagged,
      form: context.form,
    }) !== context.revision
  )
    throw new Error('Extract or prepare this job’s application brief first.');
  return context;
};
export const assertConfirmedContext = (card: Card): ApplicationContext => {
  const context = assertExtractedContext(card);
  if (!applicationFormIsCurrent(card)) {
    if (latestInspectedFormAssessment(card))
      throw new Error(
        'Review the latest form inspection in the application brief, then confirm the brief to use its findings.',
      );
    throw new Error(
      'Inspect the application form and confirm its requirements, or explicitly choose to check the form yourself.',
    );
  }
  if (!context.confirmedAt || context.confirmedRevision !== context.revision)
    throw new Error('Review and confirm this job’s application brief before drafting.');
  return context;
};
export const assertReviewedContext = (card: Card) => {
  const context = assertConfirmedContext(card);
  if (missingPersonalAnswers(context).length)
    throw new Error(
      'Answer the required personal application questions before this packet can be Ready.',
    );
  if (
    !card.packet ||
    card.packetContextRevision !== context.revision ||
    card.packetReview?.contextRevision !== context.revision ||
    card.packetReview.packetDigest !== digestPacket(card.id, card.packet)
  )
    throw new Error('This packet needs a fresh review against the confirmed application brief.');
  return context;
};
export const saveApplicationContext = (
  board: Pick<BoardContext, 'get' | 'record' | 'crewMove' | 'hasActiveRun' | 'db' | 'list'>,
  cardId: string,
  expectedSource: string,
  expectedRevision: string | null,
  data: unknown,
  confirmation: boolean | 'personal-answer',
): Card => {
  const confirm = confirmation !== false;
  const extracted = extractedJobSchema.parse(data);
  return board.db.transaction(() => {
    const card = board.get<Card>('card', cardId);
    if (card.deletedAt) throw new Error('This job was deleted.');
    if (board.hasActiveRun(cardId))
      throw new Error('Wait for the active application run to finish.');
    if (
      runsWithStatus(board, ['running']).some((run) => run.cardId === cardId) ||
      board
        .list<SubmissionAttempt>('submission_attempt')
        .some((attempt) => attempt.cardId === cardId && attempt.status === 'uncertain')
    )
      throw new Error(
        'Finish or cancel active job work and resolve uncertain submissions before changing the application brief.',
      );
    if (
      jobSourceRevision(card) !== expectedSource ||
      (card.applicationContext?.revision ?? null) !== expectedRevision
    )
      throw new Error('The job or brief changed. Review its current version.');
    const revision = applicationRevision(expectedSource, extracted);
    if (extracted.form?.status === 'inspected') {
      // An answer retains the adopted form, including its reviewed annotations. Parse the
      // stored form into the same key order as the submission before comparing their JSON.
      const expectedForm =
        confirmation === 'personal-answer'
          ? extractedJobSchema.shape.form.parse(assertConfirmedContext(card).form)
          : inspectedApplicationForm(card);
      if (JSON.stringify(extracted.form) !== JSON.stringify(expectedForm))
        throw new Error(
          'The inspected form changed. Reload and review its current fields and files.',
        );
    }
    if (confirm) {
      const inspected = latestInspectedFormAssessment(card);
      if ((card.url || inspected) && !extracted.form)
        throw new Error(
          'Inspect the application form first, or explicitly choose to check the form yourself.',
        );
      if (extracted.form?.status === 'manual' && inspected)
        throw new Error('Review and confirm the inspected form requirements before drafting.');
    }
    const same = card.applicationContext?.revision === revision;
    const now = new Date().toISOString();
    const applicationContext: ApplicationContext = {
      ...extracted,
      sourceRevision: expectedSource,
      revision,
      visibility: 'unknown',
      createdAt: now,
      provenance: confirm ? 'user' : 'extraction',
      ...(confirm
        ? { confirmedAt: now, confirmedRevision: revision }
        : same && card.applicationContext?.confirmedAt
          ? {
              confirmedAt: card.applicationContext.confirmedAt,
              confirmedRevision: revision,
            }
          : {}),
    };
    const staleApproval =
      card.state === 'awaiting_approval' &&
      (!same ||
        card.packetContextRevision !== revision ||
        card.packetReview?.contextRevision !== revision);
    const next: Card = {
      ...card,
      state: staleApproval ? 'changes_requested' : card.state,
      applicationContext,
      updatedAt: now,
      ...(!same || staleApproval ? { packetReview: undefined, packetFit: undefined } : {}),
    };
    const actor = confirm ? 'user' : 'orchestrator';
    const message = confirm
      ? 'Confirmed application brief and requirements'
      : 'Extracted application brief for user review';
    const saved = staleApproval
      ? board.crewMove(next, actor, message)
      : (board.record('card', next, actor, message).data as Card);
    if (!same || staleApproval) {
      for (const approval of board.list<Approval>('approval'))
        if (approval.cardId === cardId && approvalLifecycle.is('open', approval.status))
          board.record(
            'approval',
            { ...approval, status: 'rejected', decidedAt: now },
            'user',
            'Invalidated export approval after application context changed',
          );
      for (const approval of board.list<ComputerApproval>('computer_approval'))
        if (approval.cardId === cardId && computerApprovalLifecycle.is('open', approval.status))
          board.record(
            'computer_approval',
            { ...approval, status: 'rejected', decidedAt: now },
            'user',
            'Invalidated browser approval after application context changed',
          );
    }
    return saved;
  })();
};

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
