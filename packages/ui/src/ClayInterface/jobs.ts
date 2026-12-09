import type { Card, Role, Snapshot } from '@pitchcrew/core';
import { closedStateSet } from '../board-stages.ts';
import { stateLabels } from '../lib/labels.ts';
import { roleName } from '../lib/run-labels.ts';
import { runActivityLabel } from '../lib/work-queue.ts';
import { workflowSeat } from '@pitchcrew/core/states';
import {
  jobStep,
  reviewHold,
  reviewHoldLabels,
  snapshotStepFacts,
  type JobStep,
} from '../lib/job-step.ts';
import { jobBeadTone, trackIndex } from './helpers.ts';
import { cardPacketStage, packetTitle } from './packet-guidance.ts';
import { jobSignals, signalAsks, type Decision, type JobSignal } from './signals.ts';

export type SidebarJob = { card: Card; signal: JobSignal; status: string };

export const jobStatus = (card: Card, signal: JobSignal, roles: Role[]) => {
  const { decision, run } = signal;
  if (decision?.kind === 'packet') return decision.status ?? 'Approve packet';
  if (decision?.kind === 'browser') return 'Browser request';
  if (decision?.kind === 'brief') return 'Confirm brief';
  if (decision?.kind === 'question') return `${roleName({ roles }, decision.roleId)} asked`;
  if (run) return `${roleName({ roles }, run.roleId)} working`;
  return stateLabels[card.state];
};

/** Jobs past the lead stage, ordered: needs you, working, then most recently changed. */
export const sidebarJobs = (data: Snapshot) => {
  const signals = jobSignals(data);
  const rank = (signal: JobSignal) => (signalAsks(signal) ? 0 : signal.run ? 1 : 2);
  const jobs = data.cards
    .filter((card) => !closedStateSet.has(card.state) && card.state !== 'lead')
    .map((card) => {
      const signal = signals.get(card.id) ?? {};
      return { card, signal, status: jobStatus(card, signal, data.roles) };
    })
    .sort(
      (a, b) => rank(a.signal) - rank(b.signal) || b.card.updatedAt.localeCompare(a.card.updatedAt),
    );
  const leads = data.cards.filter((card) => card.state === 'lead');
  return { jobs, leads };
};

export const decisionTitle = (decision: Decision, data: Snapshot) => {
  const card = data.cards.find((item) => item.id === decision.cardId);
  const who = roleName(data, decision.roleId);
  if (decision.kind === 'packet') {
    const approval = data.approvals.find((item) => item.id === decision.id);
    if (approval) return packetTitle(approval, card);
    return `Approve the ${card?.company ?? ''} packet?`.replace('  ', ' ');
  }
  if (decision.kind === 'browser') return `${who} asks to use the browser`;
  if (decision.kind === 'brief') return `Confirm the ${card?.company ?? 'job'} brief`;
  return `${who} has a question`;
};

const seatName = (data: Snapshot, seat: 'scout' | 'writer' | 'reviewer', fallback: string) =>
  data.roles.find((role) => role.enabled && !role.retiredAt && workflowSeat(role) === seat)?.name ??
  fallback;

export type NextUp = { text: string; tone: 'asks' | 'working' | 'next' };

/**
 * Who has the job's next move: the user when a decision waits, the agent working on it, or the
 * next application step from the same brief, form, fit and packet gates as job details' action.
 * Shown beside clay stage tracks.
 */
export const nextUp = (card: Card, data: Snapshot): NextUp | null => {
  const signal = jobSignals(data).get(card.id) ?? {};
  const { decision, run } = signal;
  if (decision && signalAsks(signal))
    return { text: `Waiting on you: ${decisionTitle(decision, data)}`, tone: 'asks' };
  if (run) return { text: `${roleName(data, run.roleId)} is working`, tone: 'working' };
  if (decision) return { text: decision.status ?? decisionTitle(decision, data), tone: 'next' };
  const text = nextStepText(card, data);
  return text ? { text, tone: 'next' } : null;
};

/**
 * The job's next application step from the brief, form, fit and packet gates ("Next: Scout checks
 * the fit"), or null for a closed job or one with no step. It reads no decisions or runs (unlike
 * `nextUp`, it builds no job signals), so a caller that already knows who has the move can use it.
 */
export const nextStepText = (card: Card, data: Snapshot): string | null => {
  if (trackIndex(card.state) === null) return null;
  const step = jobStep(card, snapshotStepFacts(card, data.approvals));
  const scout = seatName(data, 'scout', 'Scout');
  const writer = seatName(data, 'writer', 'Writer');
  const next: Record<JobStep, string> = {
    'prepare-brief': 'you prepare the job brief',
    'confirm-brief': 'you confirm the job brief',
    'check-form': 'you check the application form',
    'answer-requirements': 'you answer the brief’s required questions',
    'evaluate-fit': `${scout} checks the fit`,
    shortlist: 'you decide whether to shortlist',
    draft: `${writer} drafts the packet`,
    revise: `${writer} revises the packet`,
    drafting: `${writer} finishes the draft`,
    review: `${seatName(data, 'reviewer', 'Reviewer')} reviews the packet`,
    export: 'you prepare the export for approval',
    approve: 'you approve the packet',
    apply: 'you apply, then record your submission',
    outcome: outcomeNext[card.state] ?? 'you record their reply',
  };
  return step ? `Next: ${next[step]}` : null;
};

const outcomeNext: Partial<Record<Card['state'], string>> = {
  submitted: 'you record their reply',
  screening: 'you prepare for screening and record the result',
  interviewing: 'you prepare for interviews and record the outcome',
  offer: 'you review the offer and record your decision',
};

export type CardLine = { text: string; tone?: 'asks' | 'working' };

/**
 * The line under a job card's identity: the user's decision, the working agent and its public
 * activity, or, while nothing runs, the named wait for the stage (who has to start next). Leads and
 * shortlisted jobs show their location, applied jobs their recorded status. A running agent is
 * never inferred from the stage alone.
 */
export const cardLine = (card: Card, signal: JobSignal, data: Snapshot): CardLine => {
  if (signal.decision)
    return {
      text: jobStatus(card, signal, data.roles),
      tone: signalAsks(signal) ? 'asks' : signal.run ? 'working' : undefined,
    };
  if (signal.run)
    return {
      text: `${roleName(data, signal.run.roleId)} · ${runActivityLabel(signal.run)}`,
      tone: 'working',
    };
  const index = trackIndex(card.state);
  if (index === null || index === 5) return { text: stateLabels[card.state] };
  if (index < 2) return { text: card.location || '' };
  const hold = reviewHold(card);
  if (hold) return { text: reviewHoldLabels[hold] };
  const writer = seatName(data, 'writer', 'Writer');
  const wait: Partial<Record<Card['state'], string>> = {
    drafting: `Ready for ${writer}`,
    changes_requested: `Changes requested · ${writer} next`,
    in_review: `Ready for ${seatName(data, 'reviewer', 'Reviewer')}`,
    agreed: 'Ready for your approval',
  };
  return { text: wait[card.state] ?? stateLabels[card.state] };
};

/**
 * Up to five summary beads for a board column heading, in the column's order: ochre when the user
 * is asked, plum and live only while an agent works, otherwise the job's place at rest.
 */
export const columnBeads = (cards: Card[], signals: Map<string, JobSignal>) =>
  cards.slice(0, 5).map((card) => {
    const signal = signals.get(card.id);
    const asks = !!signal && signalAsks(signal);
    const working = !!signal?.run && !asks;
    const tone = jobBeadTone(card.state, {
      asks,
      working,
      preparing: signal?.decision?.stage === 'preparing',
    });
    return { id: card.id, tone, live: working };
  });

export interface ClayJobWorkSummary {
  label: string | null;
  reason?: string;
  pending?: unknown;
  spinning: boolean;
}

export const clayJobCardPresentation = (
  card: Card,
  signal: JobSignal,
  data: Snapshot,
  work: ClayJobWorkSummary,
) => {
  const index = trackIndex(card.state);
  const asks = signalAsks(signal);
  const working = !!signal.run && !asks;
  // A request in flight shows even on a job that asks: its menu has closed, so this is its feedback.
  const waiting = !signal.run && work.label && (!asks || work.pending) ? work : null;
  const agent = signal.decision?.roleId ?? signal.run?.roleId;
  const line = cardLine(card, signal, data);
  const progress = index !== null && index >= 2 && index <= 4;
  const spinning = working || !!waiting?.spinning;
  const unscored = card.fit === null;
  return {
    asks,
    working,
    waiting,
    agent: spinning ? undefined : agent,
    line,
    progress,
    spinning,
    unscored,
    dataAsks: asks ? '' : undefined,
    dataWorking: spinning ? '' : undefined,
    dataUnscored: unscored ? '' : undefined,
    fitTitle: unscored ? 'Scout has not scored the fit yet' : 'Fit',
    stageTone: asks ? ('ochre' as const) : undefined,
    stage: progress ? cardPacketStage(card, data.approvals) : undefined,
  };
};
