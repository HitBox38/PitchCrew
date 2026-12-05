import type { Approval, Role, Snapshot } from '@pitchcrew/core';

export const submissionAgentProblem = (role: Role | undefined, data: Snapshot) => {
  if (!role || role.retiredAt)
    return 'Submitter is unavailable. Restore it in Crew or choose another eligible agent.';
  if (!role.enabled) return `${role.name} is paused. Enable it in Crew before starting.`;
  if (
    !role.capabilities?.computerUse ||
    !role.capabilities?.assessForms ||
    !role.capabilities?.recordSubmissions
  )
    return 'Enable browser access, form assessments and submission receipts for this agent in Crew.';
  if (!data.runtimes.some((runtime) => runtime.id === role.runtime && runtime.available))
    return 'Install and configure this agent’s runtime in Settings.';
  return '';
};

/** Visibility flags for packet decision controls based on approval and submission state. */
export const packetActionFlags = (
  approval: Pick<Approval, 'status' | 'submission'>,
  current: boolean,
  uncertain: boolean,
) => {
  const active = current && !uncertain;
  const choosing = active && approval.status !== 'pending' && !approval.submission?.requestId;
  const hasSubmission = Boolean(approval.submission);
  return {
    active,
    chooseMethod: choosing && !hasSubmission,
    manual: active && approval.submission?.method === 'manual',
    agentHandoff: choosing && hasSubmission,
    continueThread: Boolean(approval.submission?.threadId),
  };
};
