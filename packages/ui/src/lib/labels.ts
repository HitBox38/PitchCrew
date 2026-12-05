import type { CardState, JobProvider, RuntimeId } from '@pitchcrew/core';
import { retiredRuntimeLabels, type RetiredRuntimeId } from '@pitchcrew/core/states';
import {
  ChartNoAxesCombined,
  Compass,
  ClipboardList,
  NotebookPen,
  PenLine,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react';

export const signedWeight = (weight: number): string => {
  return weight > 0 ? `+${weight}` : String(weight);
};

export const stateLabels: Record<CardState, string> = {
  lead: 'New lead',
  shortlisted: 'Shortlisted',
  drafting: 'Drafting',
  in_review: 'In review',
  changes_requested: 'Changes requested',
  agreed: 'Reviewed',
  awaiting_approval: 'Awaiting approval',
  submitted: 'Submitted',
  screening: 'Screening',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  ghosted: 'No response',
};

/** Employer progress shown with a moss bead in decision history and on Home. */
export const positiveStates: ReadonlySet<CardState> = new Set([
  'screening',
  'interviewing',
  'offer',
]);

export const jobProviderLabels: Record<JobProvider, string> = {
  greenhouse: 'Greenhouse',
  ashby: 'Ashby',
  lever: 'Lever',
  comeet: 'Comeet',
  workable: 'Workable',
};

export const roleIcons = {
  scout: Search,
  writer: PenLine,
  reviewer: ShieldCheck,
  submitter: Send,
  tracker: ClipboardList,
  documenter: NotebookPen,
  'pipeline-coach': ChartNoAxesCombined,
  'career-coach': Compass,
};

export const runtimeLabels: Record<RuntimeId, string> = {
  demo: 'Demo',
  codex: 'Codex',
  'claude-code': 'Claude Code',
  'antigravity-cli': 'Antigravity CLI',
  opencode: 'OpenCode',
  'copilot-cli': 'GitHub Copilot CLI',
  goose: 'Goose',
  'kiro-cli': 'Kiro CLI',
  grok: 'Grok Build',
  pi: 'Pi',
  'oh-my-pi': 'oh-my-pi',
  hermes: 'Hermes Agent',
};

/** Display name for active and retired runtimes (used by history, Crew and chat). */
export const runtimeLabel = (runtime: string): string =>
  runtimeLabels[runtime as RuntimeId] ??
  retiredRuntimeLabels[runtime as RetiredRuntimeId] ??
  runtime;

export const weightLabels: Record<number, string> = {
  [-2]: 'Strong miss',
  [-1]: 'Miss',
  0: 'Neutral',
  1: 'Win',
  2: 'Strong win',
};

export const outcomeLabels = {
  positive: 'Positive',
  negative: 'Negative',
  neutral: 'Neutral',
  pending: 'Pending',
} as const;

/** Manual status changes said as actions ("Mark withdrawn"), on the board menu and job sheet. */
export const statusActionLabels: Partial<Record<CardState, string>> = {
  shortlisted: 'Shortlist',
  submitted: 'Mark submitted',
  screening: 'Record screening',
  interviewing: 'Record interview',
  offer: 'Record offer',
  rejected: 'Mark rejected',
  ghosted: 'Mark no response',
  withdrawn: 'Mark withdrawn',
};
