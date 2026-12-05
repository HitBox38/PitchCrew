export const assertTransition = (from: CardState, to: CardState) => {
  if (transitions[from].includes(to)) return;
  const allowed = transitions[from];
  throw new Error(
    `Cannot move ${from} to ${to}. ${
      allowed.length
        ? `The workflow allows ${from} to become: ${allowed.join(', ')}.`
        : `${from} has no further workflow moves.`
    }`,
  );
};

export const isRoleId = (value: string): boolean => {
  return (
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) &&
    value.length <= 48 &&
    ![
      'crew',
      'user',
      'system',
      'all',
      'shared',
      'con',
      'prn',
      'aux',
      'nul',
      'clock',
      'com1',
      'com2',
      'com3',
      'com4',
      'com5',
      'com6',
      'com7',
      'com8',
      'com9',
      'lpt1',
      'lpt2',
      'lpt3',
      'lpt4',
      'lpt5',
      'lpt6',
      'lpt7',
      'lpt8',
      'lpt9',
    ].includes(value)
  );
};
export const workflowSeat = (role: {
  id: RoleId;
  workflow?: WorkflowSeat | 'chat';
}): WorkflowSeat | 'chat' => {
  return (
    role.workflow ??
    (roleIds.includes(role.id as WorkflowSeat) ? (role.id as WorkflowSeat) : 'chat')
  );
};
export { boardActionLabels } from './board-action-labels.ts';
// Zod-free state machine and ids, safe to import from the UI bundle.
export const states = [
  'lead',
  'shortlisted',
  'drafting',
  'in_review',
  'changes_requested',
  'agreed',
  'awaiting_approval',
  'submitted',
  'screening',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
  'ghosted',
] as const;
export type CardState = (typeof states)[number];
export const transitions: Record<CardState, CardState[]> = {
  lead: ['shortlisted', 'withdrawn'],
  shortlisted: ['drafting', 'withdrawn'],
  drafting: ['in_review', 'changes_requested'],
  in_review: ['agreed', 'changes_requested'],
  changes_requested: ['drafting', 'withdrawn'],
  agreed: ['awaiting_approval', 'changes_requested'],
  awaiting_approval: ['agreed', 'changes_requested', 'submitted'],
  submitted: ['screening', 'interviewing', 'rejected', 'withdrawn', 'ghosted'],
  screening: ['interviewing', 'rejected', 'withdrawn', 'ghosted'],
  interviewing: ['offer', 'rejected', 'withdrawn', 'ghosted'],
  offer: ['withdrawn'],
  rejected: [],
  withdrawn: [],
  ghosted: ['screening', 'interviewing', 'withdrawn'],
};
/**
 * Crew rework that skips a step of the normal graph: reviewing an existing packet again (a fresh
 * or deep review from changes_requested, agreed or awaiting_approval) and a correction pass that
 * goes straight from review back to drafting. Only orchestrator writes (`board.crewMove`) may use
 * these; `board.move` and user drags keep the normal graph.
 */
export const reworkTransitions: Partial<Record<CardState, CardState[]>> = {
  changes_requested: ['in_review'],
  agreed: ['in_review'],
  awaiting_approval: ['in_review'],
  in_review: ['drafting'],
};
/** Moves crew work may make from a status: the normal graph plus its rework moves. */
export const crewTransitions = (from: CardState): CardState[] => [
  ...transitions[from],
  ...(reworkTransitions[from] ?? []),
];
export const runtimeIds = [
  'demo',
  'claude-code',
  'codex',
  'antigravity-cli',
  'opencode',
  'copilot-cli',
  'goose',
  'kiro-cli',
  'grok',
  'pi',
  'oh-my-pi',
  'hermes',
] as const;
export type RuntimeId = (typeof runtimeIds)[number];
/** Retired runtime IDs ignored when loading existing workspace preference/maintenance files. */
export const retiredRuntimeIds = ['gemini-cli', 'cursor-agent'] as const;
export type RetiredRuntimeId = (typeof retiredRuntimeIds)[number];
export const isRetiredRuntime = (id: string): id is RetiredRuntimeId =>
  (retiredRuntimeIds as readonly string[]).includes(id);
export const retiredRuntimeLabels: Record<RetiredRuntimeId, string> = {
  'gemini-cli': 'Gemini CLI',
  'cursor-agent': 'Cursor Agent',
};
export const retiredRuntimeReplacement: Record<RetiredRuntimeId, RuntimeId> = {
  'gemini-cli': 'antigravity-cli',
  'cursor-agent': 'grok',
};
export const retiredRuntimeMessage = (id: string): string =>
  id === 'gemini-cli'
    ? 'Gemini CLI has been retired. Choose Antigravity CLI or another runtime in Crew settings.'
    : id === 'cursor-agent'
      ? 'Cursor Agent has been retired. Choose Grok Build or another runtime in Crew settings.'
      : `The ${id} runtime is no longer supported. Choose another runtime in Crew settings.`;
export const roleIds = ['scout', 'writer', 'reviewer'] as const;
export const defaultRoleIds = [
  ...roleIds,
  'submitter',
  'tracker',
  'documenter',
  'pipeline-coach',
  'career-coach',
] as const;
export type WorkflowSeat = (typeof roleIds)[number];
export type RoleId = string;
