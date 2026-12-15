import { randomUUID } from 'node:crypto';
import {
  isRetiredRuntime,
  type ChatRequest,
  type Conversation,
  type Role,
  type Run,
  type UserInputRequest,
  type WorkQueue,
} from '@pitchcrew/core';
import { questionContinuationAllowed } from '../user-input/context.ts';
import { waitingOnUser } from '../user-input/lifecycle.ts';
import { pendingProfileEdit } from '../user-input/profile-edit.ts';
import type { CrewContext } from '../types.ts';
import { activeQueues, concurrency, runLane, queueWaiting, queuedProfileEdits } from './state.ts';
import { activeRuns, findEntity } from './queries.ts';

// The reservation covers async startup, then the live controller covers the turn.
// No persistent lock survives a failed launch, cancellation or daemon restart.
const profileEditor = new WeakMap<CrewContext, string>();
export const reservesProfile = (context: CrewContext, requestId?: string) => {
  const request = findEntity<ChatRequest>(context, 'chat_request', requestId);
  const question = findEntity<UserInputRequest>(context, 'user_input', request?.userInputId);
  return !!question && question.continuationRequestId === requestId && pendingProfileEdit(question);
};

export const deliveryReady = (context: CrewContext, role: Role, configuration: Role) =>
  role.enabled &&
  !role.retiredAt &&
  !context.runtimesPending &&
  !isRetiredRuntime(configuration.runtime) &&
  context.runtimes.some(
    (runtime) => runtime.id === configuration.runtime && !runtime.checking && runtime.available,
  ) &&
  !context.configuring.has(role.id) &&
  !context.runtimeMaintenance.held(configuration);

// Recheck transient holds at admission so pausing or disabling an edit cannot stall the board.
const readyProfileEdit = (context: CrewContext) =>
  queuedProfileEdits(context).some(({ lane, threadId, roleId, runId }) => {
    if (
      findEntity<WorkQueue>(context, 'work_queue', lane)?.paused ||
      waitingOnUser(context, threadId, roleId)
    )
      return false;
    const thread = findEntity<Conversation>(context, 'conversation', threadId);
    const role = findEntity<Role>(context, 'role', roleId);
    const origin = findEntity<Run>(context, 'run', runId);
    return (
      thread &&
      !thread.deletedAt &&
      thread.participants.includes(roleId) &&
      role &&
      deliveryReady(context, role, { ...role, ...thread.configurations[role.id] }) &&
      origin &&
      questionContinuationAllowed(context, origin)
    );
  });

export const launchProblem = (context: CrewContext, input: LaunchScope): string => {
  const editor = profileEditor.get(context);
  if (editor && (context.queueReservations.has(editor) || context.controllers.has(editor)))
    return 'Waiting for the approved profile edit to finish.';
  if (
    input.profileEdit &&
    (context.queueReservations.size || context.controllers.size || activeRuns(context).length)
  )
    return 'Waiting for active runs to finish before editing the profile.';
  const lane =
    input.routineId && !input.cardId
      ? `routine:${input.routineId}`
      : runLane(context, { ...input, id: input.rootRunId ?? input.threadId });
  const queue = findEntity<WorkQueue>(context, 'work_queue', lane);
  if (queue?.paused) return queue.reason || 'This queue is paused.';
  if (queueWaiting(context, lane)) return 'Waiting for your answer.';
  const active = activeQueues(context);
  const roots = active.get(lane);
  if (roots && (!input.rootRunId || [...roots].some((root) => root !== input.rootRunId)))
    return 'This job or conversation already has active work.';
  if (!roots && active.size >= concurrency(context)) return 'Waiting for workspace capacity.';
  // Let already admitted chains drain, but do not let a stream of fresh readers starve a writer.
  if (!roots && !input.profileEdit && readyProfileEdit(context))
    return 'Waiting for the approved profile edit to finish.';
  if (
    !input.isolated &&
    activeRuns(context).some(
      (r) => r.threadId === input.threadId && r.roleId === input.roleId && !r.reviewSeatReservation,
    )
  )
    return 'This conversation participant already has an active turn.';
  if (
    !input.isolated &&
    [...context.queueReservations.values()].some(
      (r) => r.thread === input.threadId && r.role === input.roleId,
    )
  )
    return 'This conversation participant is starting a turn.';
  return '';
};
export const reserveLaunch = async <T extends { id: string; rootRunId?: string }>(
  context: CrewContext,
  input: LaunchScope,
  launch: () => Promise<T>,
): Promise<T> => {
  const problem = launchProblem(context, input);
  if (problem) throw new QueueBusyError(problem);
  const key = randomUUID();
  const lane =
    input.routineId && !input.cardId
      ? `routine:${input.routineId}`
      : runLane(context, { ...input, id: key });
  context.queueReservations.set(key, {
    lane,
    root: input.rootRunId ?? key,
    thread: input.threadId,
    role: input.roleId,
  });
  if (input.profileEdit) profileEditor.set(context, key);
  try {
    const result = await launch();
    if (input.profileEdit) profileEditor.set(context, result.id);
    context.queueChains.set(lane, result.rootRunId ?? result.id);
    return result;
  } finally {
    context.queueReservations.delete(key);
  }
};

export class QueueBusyError extends Error {}
export interface LaunchScope {
  profileEdit?: boolean;
  isolated?: boolean;
  cardId: string | null;
  threadId: string;
  roleId: string;
  rootRunId?: string;
  routineId?: string;
}
