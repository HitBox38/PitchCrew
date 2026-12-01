import { currentExportApproval } from '@pitchcrew/board';
import { workQueueId, type Card, type WorkQueue } from '@pitchcrew/core';
import { findEntity } from './queries.ts';
import type { CrewContext } from '../types.ts';

export class SubmitterExportRequiredError extends Error {}

export const assertSubmitterExport = (
  context: CrewContext,
  roleId: string,
  cardId: string | null,
): void => {
  if (roleId !== 'submitter') return;
  if (!cardId)
    throw new SubmitterExportRequiredError('Attach a job before handing work to Submitter.');
  const card = findEntity<Card>(context, 'card', cardId);
  if (!card || card.deletedAt || !currentExportApproval(context.board, card))
    throw new SubmitterExportRequiredError(
      'Approve the current packet for export before handing work to Submitter.',
    );
};

export const submitterJobPaused = (context: CrewContext, cardId: string | null): boolean => {
  if (!cardId) return false;
  const queue = findEntity<WorkQueue>(context, 'work_queue', workQueueId(cardId, ''));
  return queue?.paused === true && queue.pauseKind === 'user';
};

export const assertSubmitterQueueable = (
  context: CrewContext,
  roleId: string,
  cardId: string | null,
): void => {
  if (roleId !== 'submitter') return;
  if (submitterJobPaused(context, cardId))
    throw new Error('Resume the job queue before handing work to Submitter.');
  assertSubmitterExport(context, roleId, cardId);
};
