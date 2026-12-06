import { runtimeLabels } from '@/lib/labels.ts';
import { jobRole, launchBlocker } from './helpers.ts';
import type { CardDetailsModel } from './types.ts';

const packetFitBlocker = (model: CardDetailsModel, roleId: string | undefined) => {
  const { card, data, brief } = model;
  // A job write rereads the brief, so a missing read is loading (or failed), not unprepared.
  if (!card.packet) return 'Draft a packet to rate its match to this job.';
  if (!brief.current) {
    return brief.failed ? 'Retry the brief to reevaluate.' : 'Loading the brief…';
  }
  if (
    !brief.current.context ||
    brief.current.context.sourceRevision !== brief.current.sourceRevision
  ) {
    return 'Prepare the current job brief before reevaluating.';
  }
  return launchBlocker(data, roleId);
};

export const packetFitState = (model: CardDetailsModel) => {
  const { card, data, busy, brief } = model;
  const role = jobRole(data, 'scout');
  const queued = (data.queue?.queues ?? [])
    .filter((queue) => queue.cardId === card.id)
    .flatMap((queue) => queue.requests)
    .some((request) => request.boardAction === 'reevaluate');
  const blocker = packetFitBlocker(model, role?.id);
  const roleSummary = role
    ? `${role.name} · ${runtimeLabels[role.runtime]}${role.runtime === 'demo' ? ' · No AI calls' : ' · Your account'}`
    : '';
  const meta =
    blocker || (brief.editing ? 'Save your brief changes before reevaluating.' : roleSummary);
  return {
    roleId: role?.id,
    queued,
    disabled: busy || brief.editing || queued || !!blocker,
    meta,
  };
};
