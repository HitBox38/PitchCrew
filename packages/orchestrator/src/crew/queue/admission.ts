import { randomUUID } from 'node:crypto';
import type { ChatRequest, UserInputRequest, WorkQueue } from '@pitchcrew/core';
import { choseProfileEdit } from '../user-input/profile-edit.ts';
import type { CrewContext } from '../types.ts';
import { activeQueues, concurrency, runLane, queueWaiting } from './state.ts';
import { activeRuns, findEntity } from './queries.ts';

// The reservation covers async startup, then the live controller covers the turn.
// No persistent lock survives a failed launch, cancellation or daemon restart.
const profileEditor = new WeakMap<CrewContext, string>();
export const reservesProfile = (context: CrewContext, requestId?: string) => {
  const request = findEntity<ChatRequest>(context, 'chat_request', requestId);
  const question = findEntity<UserInputRequest>(context, 'user_input', request?.userInputId);
  return (
    !!question &&
    question.continuationRequestId === requestId &&
    choseProfileEdit(question) &&
    !question.profileEditConfirmation?.consumed
  );
};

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
