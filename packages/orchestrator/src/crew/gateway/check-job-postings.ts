import { checkJobPostingsInput, type Card, type Role, type Run } from '@pitchcrew/core';
import { findEntity } from '../queue/queries.ts';
import type { CrewContext, RunCapability } from '../types.ts';

export const checkJobPostings = async (
  context: CrewContext,
  capability: RunCapability,
  token: string,
  input: unknown,
) => {
  const { cardIds } = checkJobPostingsInput.parse(input);
  const { runId, roleId } = capability;
  const readsBoard = cardIds.some((id) => id !== capability.cardId);
  const authorize = () => {
    const role = context.board.get<Role>('role', roleId);
    const signal = context.controllers.get(runId)?.signal;
    if (
      context.closing ||
      context.capabilities.get(token) !== capability ||
      !signal ||
      signal.aborted ||
      context.board.get<Run>('run', runId).status !== 'running' ||
      !role.enabled ||
      role.retiredAt ||
      role.capabilities?.computerUse !== true ||
      (readsBoard && role.capabilities?.manageWorkflow !== true)
    )
      throw new Error('Posting checks require an active run and permission to read these jobs.');
    return signal;
  };
  const signal = authorize();
  const results = await Promise.all(
    [...new Set(cardIds)].map(async (cardId) => {
      const card = findEntity<Card>(context, 'card', cardId);
      if (!card || card.deletedAt)
        return { cardId, status: 'could_not_verify', reason: 'The saved job is unavailable.' };
      const result = await context.jobSources.checkPosting(card.url, signal);
      const current = findEntity<Card>(context, 'card', cardId);
      if (!current || current.deletedAt || current.url !== card.url)
        return { cardId, status: 'could_not_verify', reason: 'The saved posting link changed.' };
      return { cardId, ...result };
    }),
  );
  authorize();
  return { results };
};
