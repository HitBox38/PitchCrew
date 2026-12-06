import { launchProblem } from '../queue/admission.ts';
import { queueMayStart } from '../queue/dispatch.ts';
import {
  assertSubmitterExport,
  SubmitterExportRequiredError,
  submitterJobPaused,
} from '../queue/submitter.ts';
import { reportDrainFailure } from '../queue/drain-failure.ts';
import { unsettledChatRequests } from '../queue/queries.ts';
import { createHash, randomUUID } from 'node:crypto';
import { snapshotRevision } from '../snapshot-revision.ts';
import { saveRequest } from '../conversation-queue.ts';
import { activeQueues, concurrency, nextRequestOrder } from '../queue/state.ts';
import { runLifecycle, taskLifecycle, type ChatRequest } from '@pitchcrew/core';
import { drainConversationQueue } from '../conversation-queue.ts';
import { relatedConversation, conversations } from '../conversations.ts';
import { profileUpdateInterrupted } from '../../profile-sources/mutation.ts';
import { runsWithStatus, tasksWithStatus } from '@pitchcrew/board';
import { defaultCapabilities, type Role, type Routine } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';
import { nextOccurrence } from './schedule.ts';
import { routines } from './index.ts';
import { isRoutineStarting } from './run.ts';

/** Checks at once, so overdue work starts on arming, then every second. */
export const startScheduler = (context: CrewContext): void => {
  if (context.schedulerTimer || context.closing) return;
  const check = () => {
    void schedulerCheck(context).catch((error) => reportDrainFailure(context, 'scheduler', error));
  };
  context.schedulerTimer = setInterval(check, 1000);
  context.schedulerTimer.unref();
  check();
};

const safetyInterval = 60_000;
interface SchedulerGate {
  checking: boolean;
  lastRevision?: string;
  lastPassAt?: number;
  nextDeadline?: number;
}
const gates = new WeakMap<CrewContext, SchedulerGate>();

/**
 * Admission inputs: the board, runtime and in-memory state that can unblock queued work. The
 * authentication holds in effect are taken before the pass, so one that ends during it, or later,
 * changes the next check's revision.
 */
const schedulerRevision = async (context: CrewContext): Promise<string> =>
  createHash('sha256')
    .update(
      JSON.stringify([
        await snapshotRevision(context, { live: false }),
        [...context.configuring],
        context.profileWriting,
        context.runtimeMaintenance.authenticationHolds(),
      ]),
    )
    .digest('hex');

/**
 * Runs a scheduler pass only when an input changed, a routine comes due or its window ends, an
 * interrupted runtime update is recovering, or a minute passed. Deadlines after the last pass's
 * start are kept, so one that crossed during a long pass gets a pass right after it.
 */
export const schedulerCheck = async (context: CrewContext, now = new Date()): Promise<void> => {
  const gate = gates.get(context) ?? { checking: false };
  gates.set(context, gate);
  if (gate.checking || context.scheduling) return;
  gate.checking = true;
  try {
    const time = now.getTime();
    const due =
      gate.lastPassAt === undefined ||
      (gate.nextDeadline !== undefined && gate.nextDeadline <= time) ||
      context.runtimeMaintenance.recovering ||
      time - gate.lastPassAt >= safetyInterval;
    // A revision that cannot be computed runs the pass and records nothing to compare against.
    const revision = await schedulerRevision(context).catch(() => undefined);
    if (!due && revision !== undefined && revision === gate.lastRevision) return;
    if (!(await tickRoutines(context, now))) return;
    gate.lastRevision = revision;
    gate.lastPassAt = time;
    // A routine still due after this pass was postponed; the pass closes it once `endsAt < now`.
    const upcoming = routines(context)
      .filter((routine) => routine.enabled && !routine.deletedAt && routine.nextRunAt)
      .map((routine) => {
        const due = Date.parse(routine.nextRunAt!);
        return due > time || !routine.endsAt ? due : Date.parse(routine.endsAt) + 1;
      })
      .filter((at) => at > time);
    gate.nextDeadline = upcoming.length ? Math.min(...upcoming) : undefined;
  } finally {
    gate.checking = false;
  }
};

/**
 * Returns whether the pass ran; it does not while closing, initializing, waiting for the first
 * runtime check or already scheduling. Its end changes the revision, so the next check runs a pass.
 */
export const tickRoutines = async (context: CrewContext, now = new Date()): Promise<boolean> => {
  if (context.closing || context.initializing || context.runtimesPending || context.scheduling)
    return false;
  context.scheduling = true;
  try {
    context.runtimeMaintenance.pruneLimits();
    await context.runtimeMaintenance.recover();
    // A tick's own task drain starts the conversation drain when it finishes. A drain already in
    // flight only records another pass, so the tick examines conversation requests itself.
    const busy = context.draining;
    await context.drainTasks();
    if (busy) await drainConversationQueue(context);
    for (const candidate of routines(context).sort(
      (a, b) => Date.parse(a.nextRunAt ?? a.createdAt) - Date.parse(b.nextRunAt ?? b.createdAt),
    )) {
      if (context.closing) break;
      const routine = context.board.get<Routine>('routine', candidate.id);
      if (routine.deletedAt || isRoutineStarting(context, routine.id)) continue;
      if (!routine.enabled || !routine.nextRunAt || Date.parse(routine.nextRunAt) > now.getTime())
        continue;
      if (routine.conversationId) {
        // A deleted conversation has no projection; looking it up by ID would throw and stop
        // every later routine on each tick.
        const target = conversations(context).find((item) => item.id === routine.conversationId);
        if (
          !target ||
          !target.participants.includes(routine.roleId) ||
          target.cardId !== routine.cardId
        )
          continue;
      }
      if (routine.endsAt && Date.parse(routine.endsAt) < now.getTime()) {
        context.board.record(
          'routine',
          { ...routine, nextRunAt: null, updatedAt: now.toISOString() },
          'system',
          `Routine ended: ${routine.name}`,
        );
        continue;
      }
      const role = context.board.get<Role>('role', routine.roleId);
      if (
        !role.enabled ||
        role.retiredAt ||
        context.profileWriting ||
        profileUpdateInterrupted(context) ||
        context.configuring.has(role.id) ||
        !context.runtimes.some((runtime) => runtime.id === role.runtime && runtime.available)
      )
        continue;
      if (unsettledChatRequests(context).some((r) => r.routine?.routineId === routine.id)) continue;
      if (
        runsWithStatus(context.board, runLifecycle.groups.live).some(
          (run) =>
            run.routineId === routine.id ||
            (routine.lastRunId && run.rootRunId === routine.lastRunId),
        )
      )
        continue;
      if (!routine.cardId && activeQueues(context).size >= concurrency(context)) continue;
      if (
        routine.lastRunId &&
        tasksWithStatus(context.board, taskLifecycle.groups.live).some(
          (task) => task.rootRunId === routine.lastRunId,
        )
      )
        continue;
      if (routine.updatedBy !== 'user') {
        const source = context.board.get<Role>('role', routine.updatedBy);
        const permissions = { ...defaultCapabilities, ...source.capabilities };
        if (
          !source.enabled ||
          source.retiredAt ||
          !permissions.manageRoutines ||
          (source.id !== role.id && !permissions.invokeAgents)
        )
          continue;
      }
      if (context.runtimeMaintenance.held(role)) continue;
      try {
        const auth = await context.runtimeMaintenance.authenticate(role);
        if (auth.status === 'missing' || context.runtimeMaintenance.isUpdating(role.runtime))
          continue;
      } catch {
        continue;
      }
      if (context.board.get<Routine>('routine', routine.id).updatedAt !== routine.updatedAt)
        continue;
      const threadId =
        routine.conversationId ??
        relatedConversation(context, 'routine', routine.id, role.id, routine.cardId, routine.name)
          .id;
      if (
        !routine.cardId &&
        (launchProblem(context, {
          cardId: null,
          threadId,
          roleId: role.id,
          routineId: routine.id,
        }) ||
          !(await queueMayStart(context, `routine:${routine.id}`, routine.id)))
      )
        continue;
      const scheduledFor = routine.nextRunAt;
      // Job occurrences commit with their queued request; background work consumes before launch.
      const runCount = routine.runCount + 1;
      const nextRunAt =
        routine.maxRuns && runCount >= routine.maxRuns
          ? null
          : nextOccurrence(routine, now.toISOString());
      const consume = () =>
        context.board.record(
          'routine',
          {
            ...routine,
            runCount,
            nextRunAt,
            lastScheduledAt: scheduledFor,
            error: '',
            updatedAt: now.toISOString(),
          },
          'system',
          `Dispatched routine: ${routine.name}`,
        );
      try {
        if (role.id === 'submitter' && submitterJobPaused(context, routine.cardId)) continue;
        assertSubmitterExport(context, role.id, routine.cardId);
        if (routine.cardId) {
          const request: ChatRequest = {
            id: randomUUID(),
            messageId: randomUUID(),
            threadId,
            content: routine.content,
            attachments: [],
            createdAt: now.toISOString(),
            order: nextRequestOrder(context, 'queue'),
            routine: { routineId: routine.id, scheduledFor },
            deliveries: [{ roleId: role.id, status: 'queued', runId: null, error: '' }],
          };
          context.board.db.transaction(() => {
            consume();
            context.addMessage(
              threadId,
              'system',
              role.id,
              `Scheduled action: ${routine.content}`,
              routine.cardId,
              null,
              request.messageId,
            );
            saveRequest(context, request);
          })();
          await drainConversationQueue(context);
          continue;
        }
        consume();
        const run = await context.startChatRun(
          role.id,
          routine.content,
          routine.cardId,
          threadId,
          undefined,
          { routineId: routine.id, scheduledFor },
        );
        const latest = context.board.get<Routine>('routine', routine.id);
        context.board.record(
          'routine',
          { ...latest, lastRunId: run.id },
          'system',
          `Started routine: ${routine.name}`,
        );
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Could not start the scheduled action.';
        const latest = context.board.get<Routine>('routine', routine.id);
        if (error instanceof SubmitterExportRequiredError && latest.error === message) continue;
        context.board.record(
          'routine',
          { ...latest, error: message },
          'system',
          `Routine failed: ${routine.name}`,
        );
        context.addMessage(
          routine.conversationId ??
            relatedConversation(
              context,
              'routine',
              routine.id,
              role.id,
              routine.cardId,
              routine.name,
            ).id,
          'system',
          role.id,
          `Routine “${routine.name}” could not start: ${message}`,
          routine.cardId,
          null,
        );
      }
    }
  } finally {
    context.scheduling = false;
  }
  return true;
};
