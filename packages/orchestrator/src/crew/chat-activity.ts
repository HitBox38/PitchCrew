import {
  activityLimits,
  activityLine,
  compactRun,
  isActivityToolKind,
  isReviewedMcpTool,
  isRuntimeStep,
  type ActivityToolKind,
  type Run,
  type RunActivity,
  type RuntimeActivity,
  type RuntimeToolFailure,
  type ToolFailureObservation,
} from '@pitchcrew/core';
import { jobPostingCheckProgress, jobPostingCheckRoutine } from '@pitchcrew/core/base-routines';
import type { CrewContext, SkillEvidence } from './types.ts';
import { runSkillDelivery } from '@pitchcrew/core/skill-delivery';
import { skillAgent } from '@pitchcrew/core/telemetry-skills';
import { observeSkills } from '../telemetry/funnel.ts';
import {
  checkpointActivity,
  clearActivityCheckpoint,
  restoreActivityCheckpoints,
} from './chat-activity-checkpoints.ts';
import { recordToolFailure } from '../telemetry/tool-failures.ts';

export { restoreActivityCheckpoints };

// A bounded tail of evicted active steps preserves their observed start if completion arrives late.
// Finished runs release these timestamps; this is not another persisted activity history.
const evictedStarts = new WeakMap<CrewContext, Map<string, Map<string, string>>>();
// Live thinking text, keyed by run id then step id. Never written to entries, events or checkpoints.
const thinkingText = new WeakMap<CrewContext, Map<string, Map<string, string>>>();
const stashThinking = (context: CrewContext, runId: string, id: string, text: string) => {
  let runs = thinkingText.get(context);
  if (!runs) thinkingText.set(context, (runs = new Map()));
  let steps = runs.get(runId);
  if (!steps) runs.set(runId, (steps = new Map()));
  steps.set(id, text);
};
const dropThinking = (context: CrewContext, runId: string, id: string) => {
  thinkingText.get(context)?.get(runId)?.delete(id);
};
/** Thinking text included in the live snapshot digest. The digest itself is not stored. */
export const liveThinkingRevision = (context: CrewContext) =>
  [...(thinkingText.get(context) ?? [])].map(([runId, steps]) => [runId, [...steps]]);
const rememberEvictedStart = (
  context: CrewContext,
  runId: string,
  id: string,
  startedAt: string,
) => {
  let runs = evictedStarts.get(context);
  if (!runs) evictedStarts.set(context, (runs = new Map()));
  let entries = runs.get(runId);
  if (!entries) runs.set(runId, (entries = new Map()));
  entries.delete(id);
  entries.set(id, startedAt);
  if (entries.size > activityLimits.entries) entries.delete(entries.keys().next().value!);
};

export const activityRuns = (context: CrewContext, includeSaved = false): Run[] => {
  const runs = includeSaved
    ? context.board.list<Run>('run').filter((run) => !!run.threadId && !run.reviewSeatReservation)
    : [...context.runActivities.keys()].map((id) => context.board.get<Run>('run', id));
  const thinking = thinkingText.get(context);
  return runs.map((run) => {
    const live = context.runActivities.get(run.id);
    const hasEntries = !!live && (live.entries.length > 0 || live.truncated);
    const steps = thinking?.get(run.id);
    const activity =
      hasEntries && steps?.size
        ? live!.entries.map((entry) => {
            if (entry.kind !== 'reasoning') return entry;
            const text = steps.get(entry.id);
            return text ? { ...entry, text } : entry;
          })
        : live?.entries;
    // Skill/instruction snapshots stay out of live frames; only the effective model remains.
    return {
      ...compactRun(run),
      ...(live?.phase && run.status === 'running' ? { message: live.phase } : {}),
      ...(hasEntries ? { activity, activityTruncated: live.truncated } : {}),
    };
  });
};

/**
 * Records a transient live phase for a running chat turn (startup, MCP connection, model turn,
 * preparing a tool call) without appending a board event or checkpointing SQLite.
 */
export const recordRunPhase = (context: CrewContext, runId: string, phase: string): void => {
  const run = context.board.get<Run>('run', runId);
  if (
    !run.threadId ||
    run.reviewSeatReservation ||
    run.status !== 'running' ||
    context.closing ||
    context.controllers.get(runId)?.signal.aborted
  )
    return;
  const trimmed = phase.trim().slice(0, activityLimits.label);
  if (!trimmed) return;
  const state = context.runActivities.get(runId) ?? { entries: [], truncated: false };
  if (state.phase === trimmed) return;
  state.phase = trimmed;
  context.runActivities.set(runId, state);
  context.publishChat();
};

/**
 * A tool step's kind and detail carry over from its earlier updates; its reason lasts only while
 * it has failed. Callers already clean these, but this is the last stop before events,
 * checkpoints and the stream, so they are bounded and redacted again.
 */
const toolFields = (update: RuntimeActivity, existing: RunActivity | undefined) => {
  const tool = isActivityToolKind(update.tool) ? update.tool : existing?.tool;
  const detail = activityLine(update.detail, activityLimits.detail) ?? existing?.detail;
  const error =
    update.status === 'failed'
      ? (activityLine(update.error, activityLimits.error) ?? existing?.error)
      : undefined;
  return { ...(tool ? { tool } : {}), ...(detail ? { detail } : {}), ...(error ? { error } : {}) };
};

/** Records a step update; returns the step as saved, or nothing when the turn no longer takes it. */
export const recordChatActivity = (
  context: CrewContext,
  runId: string,
  update: RuntimeActivity,
  { latest = false, runtime = false }: { latest?: boolean; runtime?: boolean } = {},
): RunActivity | undefined => {
  const id = update.id.slice(0, activityLimits.id);
  if (!runtime && isRuntimeStep({ id }))
    throw new Error(`Activity step id "${id}" uses the reserved native- runtime prefix.`);
  const run = context.board.get<Run>('run', runId);
  if (
    !run.threadId ||
    run.reviewSeatReservation ||
    run.status !== 'running' ||
    context.closing ||
    context.controllers.get(runId)?.signal.aborted
  )
    return;
  const state = context.runActivities.get(runId) ?? { entries: [], truncated: false };
  const existing = state.entries.find((entry) => entry.id === id);
  const forgotten = evictedStarts.get(context)?.get(runId);
  const observedStart = forgotten?.get(id);
  forgotten?.delete(id);
  if (!existing && state.entries.length >= activityLimits.entries) {
    state.truncated = true;
    // Successful work yields before failures, interruptions or still-active steps.
    // If the entire window is active, its oldest step yields to the current one.
    const completed = state.entries.findIndex((entry) => entry.status === 'completed');
    const settled = state.entries.findIndex((entry) => entry.status !== 'running');
    const [evicted] = state.entries.splice(
      completed !== -1 ? completed : settled !== -1 ? settled : 0,
      1,
    );
    dropThinking(context, runId, evicted!.id);
    if (evicted!.status === 'running')
      rememberEvictedStart(context, runId, evicted!.id, evicted!.startedAt);
  }
  if (update.kind === 'reasoning' && update.text) stashThinking(context, runId, id, update.text);
  const now = new Date().toISOString();
  // Rebuilt field by field: anything else an update carries (a transient failure) is dropped.
  const entry: RunActivity = {
    id,
    kind: update.kind,
    status: update.status,
    label: update.label.slice(0, activityLimits.label),
    text: update.kind === 'commentary' ? update.text?.slice(0, activityLimits.text) : undefined,
    ...(update.kind === 'tool' ? toolFields(update, existing) : {}),
    startedAt: existing?.startedAt ?? observedStart ?? now,
    finishedAt: update.status === 'running' ? null : (existing?.finishedAt ?? now),
  };
  // Keep the latest tally available for the failure reply even if later activity fills the timeline.
  if (
    run.routineId === jobPostingCheckRoutine.id &&
    id.startsWith('progress-') &&
    entry.text
      ?.replace(/^[^\p{L}\p{N}]+/u, '')
      .toLowerCase()
      .startsWith(jobPostingCheckProgress.toLowerCase())
  )
    state.postingCheckProgress = entry.text;
  // A row an earlier step started, continued now (an approved browser action carried out after
  // other calls), moves to the latest position: "latest step" readers follow position.
  state.entries =
    existing && !latest
      ? state.entries.map((current) => (current === existing ? entry : current))
      : [...state.entries.filter((current) => current !== existing), entry];
  if (entry.status === 'running') state.phase = undefined;
  else if (entry.kind === 'tool' && !state.entries.some((item) => item.status === 'running'))
    state.phase = 'Waiting for response…';
  context.runActivities.set(runId, state);
  checkpointActivity(context, runId);
  context.publishChat();
  return entry;
};

/**
 * A runtime's own failed tool call in closed words: the reason with the reviewed tool name (a
 * Pitchcrew call that never reached the daemon), or with only the call's kind.
 */
const runtimeFailure = (
  failure: RuntimeToolFailure,
  kind: ActivityToolKind,
): ToolFailureObservation =>
  isReviewedMcpTool(failure.tool)
    ? {
        error_source: 'tool_call',
        error_category: failure.reason,
        error_tool: failure.tool,
        error_boundary: 'runtime',
      }
    : { error_source: 'runtime_tool', error_category: failure.reason, error_tool_kind: kind };

/**
 * A runtime's activity callback. Records the step and, when the turn shows one of the runtime's
 * own tool calls as failed, reports it in closed words. The run token finds the capability that
 * bounds and groups the run's reports.
 */
export const recordRuntimeActivity = (
  context: CrewContext,
  runId: string,
  token: string,
  { failure, ...update }: RuntimeActivity,
) => {
  const step = recordChatActivity(context, runId, update, { runtime: true });
  const capability = context.capabilities.get(token);
  if (step?.status !== 'failed' || !failure || !capability) return;
  recordToolFailure(context, capability, runtimeFailure(failure, step.tool ?? 'other'));
};

/**
 * A runtime's failed tool call in a run that shows no steps (a workflow run): reported in closed
 * words only while a turn would still record a step, and never recorded, shown or saved itself.
 */
export const reportRuntimeFailure = (
  context: CrewContext,
  runId: string,
  token: string,
  failure: RuntimeToolFailure & { kind: ActivityToolKind },
) => {
  try {
    const capability = context.capabilities.get(token);
    if (context.closing || !capability || context.controllers.get(runId)?.signal.aborted) return;
    const run = context.board.get<Run>('run', runId);
    if (run.status !== 'running' || run.reviewSeatReservation) return;
    const kind = isActivityToolKind(failure.kind) ? failure.kind : 'other';
    recordToolFailure(context, capability, runtimeFailure(failure, kind));
  } catch {
    // Diagnostics must never change a run; a run that is gone reports nothing.
  }
};

export const finishChatActivity = (
  context: CrewContext,
  runId: string,
  evidence?: SkillEvidence,
) => {
  const state = context.runActivities.get(runId);
  const hasActivity = state && (state.entries.length || state.truncated);
  if (hasActivity || evidence) {
    const run = { ...context.board.get<Run>('run', runId) };
    // A successful read confirms an agent ran even if it was interrupted later.
    const usage =
      evidence &&
      !run.skillUsage &&
      (run.status === 'completed' || run.status === 'waiting' || evidence.readSkillIds.size > 0)
        ? runSkillDelivery(evidence.skills, evidence.readSkillIds, evidence.selectedSkills)
        : undefined;
    if (hasActivity) {
      const now = new Date().toISOString();
      run.activity = state.entries.map((entry) =>
        entry.status === 'running'
          ? { ...entry, status: 'interrupted' as const, finishedAt: now }
          : entry,
      );
      run.activityTruncated = state.truncated;
    }
    if (usage) run.skillUsage = usage;
    if (hasActivity || usage) context.board.record('run', run, run.roleId, 'Saved turn activity');
    if (usage && evidence)
      observeSkills(context, evidence.skills, usage, { agent: skillAgent(run.roleId) });
  }
  context.runActivities.delete(runId);
  clearActivityCheckpoint(context, runId);
  evictedStarts.get(context)?.delete(runId);
  thinkingText.get(context)?.delete(runId);
  context.publishChat(true);
};
