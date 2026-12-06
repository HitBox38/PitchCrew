import { codeTargetKinds, stepIcons, turnPresentation } from './constants.ts';
import { runtimeLabel } from '../lib/labels.ts';
import { reasoningLabels } from '../lib/reasoning.ts';
import { browserActionPublic } from '@pitchcrew/core/browser-action-labels';
import { isRuntimeStep } from '@pitchcrew/core/tool-activity';
import { transcriptOrder } from '@pitchcrew/core/transcript-order';
import { activitySummary } from './activity-summary.ts';
import { visibleTranscriptMessages } from './transcript-messages.ts';
import type { BeadStatus } from '@/ClayInterface/helpers.ts';
import type { AgentTask, ChatRequest, ComputerApproval } from '@pitchcrew/core';
import type { ChatMessage, Run, RunActivity, RuntimeModel, TranscriptItem } from '@pitchcrew/core';
export type { TranscriptItem } from '@pitchcrew/core';

export const transcriptItems = (
  messages: ChatMessage[],
  runs: Run[],
  thread: string,
  context: {
    requests?: ChatRequest[];
    tasks?: AgentTask[];
    positions?: ReadonlyMap<string, string>;
    dispatchRuns?: Run[];
  } = {},
): TranscriptItem[] => {
  const dispatchRuns = (context.dispatchRuns ?? runs).filter(
    (run) =>
      run.threadId === thread &&
      ['chat', 'workflow'].includes(run.mode ?? '') &&
      !run.reviewSeatReservation,
  );
  const startedRequests = new Set(
    dispatchRuns.flatMap((run) => (run.requestId ? [run.requestId] : [])),
  );
  const visible = visibleTranscriptMessages(
    messages,
    context.requests,
    context.tasks,
    startedRequests,
  );
  const displayedRuns = runs.filter(
    (run) =>
      run.threadId === thread &&
      ['chat', 'workflow'].includes(run.mode ?? '') &&
      !run.reviewSeatReservation &&
      (run.activity?.length || ['running', 'waiting', 'failed', 'cancelled'].includes(run.status)),
  );
  const byMessage = new Map(visible.map((message) => [message.id, message]));
  const byRun = new Map(displayedRuns.map((run) => [run.id, run]));
  return transcriptOrder(
    visible.map((message) => ({
      id: message.id,
      createdAt: message.createdAt,
      sender: message.from,
      recipient: message.to,
      runId: message.runId,
      notification: message.notification,
      userInput: message.userInput?.kind,
      content: message.content,
      positionedAt: context.positions?.get(message.id),
    })),
    displayedRuns,
    {
      requests: context.requests,
      dispatchRuns,
    },
  ).map((item) =>
    item.kind === 'message'
      ? {
          kind: 'message',
          id: item.id,
          createdAt: item.createdAt,
          message: byMessage.get(item.id)!,
        }
      : {
          kind: 'turn',
          id: item.id,
          createdAt: item.createdAt,
          run: byRun.get(item.runId!)!,
        },
  );
};

export const activityGroups = (entries: RunActivity[]) => {
  const groups: { id: string; kind: 'commentary' | 'work'; entries: RunActivity[] }[] = [];
  for (const entry of entries) {
    if (entry.kind === 'commentary' && !entry.text?.trim()) continue;
    const kind = entry.kind === 'commentary' ? 'commentary' : 'work';
    const last = groups.at(-1);
    if (last?.kind === 'work' && kind === 'work') last.entries.push(entry);
    else groups.push({ id: entry.id, kind, entries: [entry] });
  }
  return groups;
};

/**
 * Which glyph a step shows: thinking, or its tool kind. Steps saved before kinds were recorded,
 * and kinds this renderer does not know, get the generic tool glyph: they were tool calls, so it
 * claims nothing more, and every title in a turn stays on one alignment line.
 */
export const stepGlyph = (entry: RunActivity): keyof typeof stepIcons => {
  if (entry.kind === 'reasoning') return 'thinking';
  return entry.tool && Object.hasOwn(stepIcons, entry.tool) ? entry.tool : 'other';
};

/**
 * Whether a step's target is literal input, set in the code face: only a runtime's own command,
 * file, search or fetch call carries one. Crew steps reuse those kinds for plain words (a state, a
 * saved query, a company and title), and every other target is words too, so they keep the
 * reading face.
 */
export const codeTarget = (entry: RunActivity) =>
  isRuntimeStep(entry) && !!entry.tool && codeTargetKinds.has(entry.tool);

/**
 * Why a step failed, for its reason line and details. Only failed steps have one: a request the
 * user declined finished, a pause for their control was interrupted, and a step waiting on them
 * has not failed.
 */
export const stepReason = (entry: RunActivity, waiting: boolean) =>
  entry.status === 'failed' && !waiting && entry.error ? entry.error : undefined;

export const elapsedLabel = (milliseconds: number) => {
  const elapsed = Math.max(0, Math.floor(milliseconds / 1000));
  if (!Number.isFinite(elapsed)) return '0s';
  return elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
};

const genericStartupMessages = new Set(['Preparing a reply…', 'Agent started. Preparing a reply…']);

const liveMessage = (message: string) => {
  const trimmed = message.trim();
  return trimmed && !genericStartupMessages.has(trimmed) ? trimmed : 'Working…';
};

/** Live phase for an active turn while no step is currently running. */
export const liveTurnPhase = (run: Run, replying: boolean): string | null => {
  if (run.status !== 'running') return null;
  if (run.activity?.some((entry) => entry.status === 'running')) return null;
  if (replying) return 'Replying…';
  return liveMessage(run.message);
};

export const turnStatus = (run: Run, replying: boolean) => {
  const presentation = turnPresentation[run.status];
  if (run.status !== 'running') return { ...presentation, status: presentation.label };
  const phase = run.activity?.findLast(
    (entry) => entry.status === 'running' && entry.kind !== 'commentary',
  );
  return {
    ...presentation,
    status: replying ? 'Replying…' : (phase?.label ?? liveMessage(run.message)),
  };
};

/**
 * The model and reasoning a turn actually ran with. Compact snapshots carry the derived
 * `model`/`reasoning`; full snapshots still have the configuration snapshot. A runtime catalog,
 * when supplied, replaces the raw model id with its display label.
 */
export const runModel = (run: Run, models?: readonly RuntimeModel[]) => {
  const role = run.configuration?.role;
  const model = run.model || role?.model;
  const reasoning = run.reasoning ?? role?.reasoning;
  const label = model && (models?.find((item) => item.value === model)?.label || model);
  return [label || runtimeLabel(run.runtime), reasoning && reasoningLabels[reasoning]]
    .filter(Boolean)
    .join(' · ');
};

const turnTriggerOutcomes: Record<Run['status'], string> = {
  completed: 'Worked',
  running: 'Working',
  waiting: 'Waiting for you',
  failed: 'Run failed',
  cancelled: 'Stopped',
};

export const turnTriggerPresentation = (
  run: Run,
  wait: {
    answered: boolean;
    approval?: Pick<ComputerApproval, 'action' | 'page'>;
    held: boolean;
    waiting: boolean;
    replying: boolean;
  },
) => {
  const handedOff = run.status === 'waiting' && wait.answered;
  const status: BeadStatus = handedOff ? 'queued' : wait.waiting ? 'waiting' : run.status;
  const entries = run.activity ?? [];
  const failed = entries.some((entry) => entry.status === 'failed');
  const livePhase = wait.waiting ? null : liveTurnPhase(run, wait.replying);
  let label = turnTriggerOutcomes[run.status];
  if (handedOff) label = 'Answer saved';
  else if (wait.approval) label = 'Waiting for your OK';
  else if (wait.held) label = 'Paused · you have control';
  else if (run.status === 'running' && wait.replying) label = 'Replying';
  else if (livePhase) label = livePhase.replace(/…$/, '');
  return {
    status,
    label,
    waitText: wait.approval ? browserActionPublic(wait.approval.action, wait.approval.page) : null,
    showDuration: !wait.approval && !wait.held,
    summary: activitySummary(entries),
    failed: failed || undefined,
  };
};
