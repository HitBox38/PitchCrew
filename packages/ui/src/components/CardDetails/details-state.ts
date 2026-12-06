import { cardLifecycle } from '@pitchcrew/core/lifecycles';
import { workflowSeat } from '@pitchcrew/core/states';
import type { Card, Role, Snapshot } from '@pitchcrew/core';
import { postSubmissionStates } from '@/lib/job-step.ts';
import type { ApplicationSection, CardDetailsContentProps } from './types.ts';
import { applicationRows, jobRole } from './helpers.ts';

/** Translates legacy per-card run actions to queued crew actions before posting. */
export const dispatchCardAction = (
  cardId: string,
  roles: Role[],
  action: CardDetailsContentProps['action'],
  path: string,
  body?: unknown,
  success?: string,
) => {
  if (path === `/cards/${cardId}/run`) {
    const roleId = (body as { roleId: string }).roleId;
    const seat = workflowSeat(roles.find((role) => role.id === roleId)!);
    return action(
      '/queue/actions',
      'POST',
      {
        cardId,
        roleId,
        action: seat === 'scout' ? 'fit' : seat === 'writer' ? 'draft' : 'review',
      },
      'Crew action queued',
    ).catch(() => {});
  }
  return action(path, 'POST', body, success).catch(() => {});
};

/** Default open Application sections when the user hasn't manually toggled them. */
export const defaultApplicationSections = (
  card: Card,
  briefConfirmed: boolean,
  exported: boolean,
): ApplicationSection[] => {
  if (postSubmissionStates.has(card.state)) return [];
  const current = applicationRows(card, briefConfirmed, exported).find((row) => !row.done)?.id;
  if (!current) return [];
  // While revising, Reviews (what Reviewer asked for) opens beside the documents to change.
  const revising = card.state === 'changes_requested' && Boolean(card.packet);
  return revising ? [current, 'reviews'] : [current];
};

/** Adds an Application section to the open list without duplicating it. */
export const addApplicationSection = (
  current: ApplicationSection[] | null,
  fallback: ApplicationSection[],
  section: ApplicationSection,
): ApplicationSection[] => {
  const open = current ?? fallback;
  return open.includes(section) ? open : [...open, section];
};

/** The default role id to run for the card's current workflow state. */
export const cardRunRoleId = (card: Card, data: Snapshot, writerRoleId: string | undefined) => {
  if (card.state === 'lead') return jobRole(data, 'scout')?.id;
  if (cardLifecycle.is('draftable', card.state)) return writerRoleId;
  return jobRole(data, 'reviewer')?.id;
};

/** Why the posting cannot be edited right now, or an empty string if editing is allowed. */
export const cardEditBlocker = (
  card: Card,
  options: { busy: boolean; sourceCurrent?: boolean; dirty: boolean },
) => {
  if (options.busy) return 'Finish active job work before editing.';
  if (!options.sourceCurrent) return 'Wait for the current posting before editing.';
  if (card.submissionAttempts?.some((attempt) => attempt.status === 'uncertain'))
    return 'Resolve the uncertain submission before editing.';
  if (options.dirty) return 'Save or discard your other job edits first.';
  return '';
};
