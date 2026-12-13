import { deliveryLifecycle } from '@pitchcrew/core/lifecycles';
import type { ChatRequest, Snapshot, WorkspaceQueue, WorkQueueView } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';
import { lineWords } from '@/lib/ready-line.ts';
import { requestLabel, roleName } from '@/lib/run-labels.ts';
import { capitalize } from '@/lib/text.ts';
import type { QueueHeadPreview, QueueMoves } from './types.ts';

export const slotFact = (active: number, concurrency: number) => {
  const base = `${active} of ${concurrency} ${concurrency === 1 ? 'slot' : 'slots'}`;
  const free = Math.max(0, concurrency - active);
  return active > 0 && free > 0 ? `${base} · ${free} free` : base;
};

export const backgroundLine = (count: number) =>
  `${count} background ${count === 1 ? 'routine' : 'routines'}`;

/**
 * Only shown when capacity math needs explaining (background routines or lowered limit): adds
 * breakdown context without repeating the title's "N of M slots" fact unless over the limit.
 */
export const slotSummaryParts = (queue: WorkspaceQueue) => {
  const over = queue.active > queue.concurrency;
  if (!queue.background && !over) return null;
  const activeQueues = Math.max(0, queue.active - queue.background);
  const queueWord = `${activeQueues} ${activeQueues === 1 ? 'queue' : 'queues'}`;
  const bgWord = queue.background ? backgroundLine(queue.background) : '';
  const lead = over
    ? queue.background && activeQueues
      ? `${queueWord} and ${bgWord} · ${queue.active} of ${queue.concurrency} slots in use`
      : `${queue.active} of ${queue.concurrency} slots in use`
    : activeQueues
      ? `${queueWord} and ${bgWord}`
      : `${capitalize(bgWord)} running`;
  const tail = over ? 'Running work finishes before new work starts.' : '';
  return { lead, tail, over };
};

export const placeLabel = (place: 'starting' | 'checking' | number) =>
  place === 'checking'
    ? 'Checking runtimes…'
    : place === 'starting'
      ? 'Starting'
      : capitalize(lineWords(place));

/** Requests queued after any currently engaged (running or waiting) delivery. */
export const subsequentRequests = (
  queue: WorkQueueView,
  activeSlot = queue.state === 'running',
): ChatRequest[] =>
  activeSlot
    ? queue.requests.filter(
        (request) =>
          !request.deliveries.some((delivery) => deliveryLifecycle.is('engaged', delivery.status)),
      )
    : queue.requests;

export const isSingleEditable = (requests: readonly ChatRequest[], tasksCount: number) => {
  if (requests.length !== 1 || tasksCount) return false;
  const [single] = requests;
  return Boolean(
    single &&
    !single.boardAction &&
    !single.routine &&
    !single.fromHandoff &&
    !single.deliveries.some((d) => d.runId),
  );
};

export const queueRequestHeading = (
  requestsCount: number,
  tasksCount: number,
  running: boolean,
  previewed = false,
  editableSingle = false,
) => {
  if (previewed && !running && requestsCount + tasksCount === 1)
    return editableSingle ? 'Edit step' : 'Step options';
  const stepWord = running
    ? `${requestsCount} queued after this`
    : `${requestsCount} ${requestsCount === 1 ? 'step' : 'steps'}`;
  if (requestsCount && tasksCount)
    return `${stepWord} · ${tasksCount} crew ${tasksCount === 1 ? 'follow-up' : 'follow-ups'}`;
  if (requestsCount) return stepWord;
  if (tasksCount) return `${tasksCount} crew ${tasksCount === 1 ? 'follow-up' : 'follow-ups'}`;
  return '';
};

/** Compact preview of the next action on a collapsed queue card. */
export const headPreview = (queue: WorkQueueView, data: Snapshot): QueueHeadPreview | null => {
  const head = queue.requests[0];
  if (head) {
    const delivery =
      head.deliveries.find((entry) => entry.status === 'queued') ?? head.deliveries[0];
    const roleId = delivery?.roleId ?? null;
    const label = requestLabel(head, data);
    const second = queue.requests[1];
    const chain =
      head.boardAction && second?.boardAction ? `${label} → ${requestLabel(second, data)}` : null;
    return {
      roleId,
      agent: roleId ? roleName(data, roleId) : null,
      label,
      chain,
      remaining: Math.max(0, queue.requests.length - (chain ? 2 : 1)) + queue.tasks.length,
    };
  }
  const task = queue.tasks.find((entry) => entry.status === 'queued') ?? queue.tasks[0];
  if (!task) return null;
  return {
    roleId: task.roleId,
    agent: roleName(data, task.roleId),
    label: task.content,
    chain: null,
    remaining: Math.max(0, queue.tasks.length - 1),
  };
};

/** Pending question prompt for a waiting queue, when available in the snapshot. */
export const pendingQuestionText = (queue: WorkQueueView, data: Snapshot) =>
  data.userInputs?.find(
    (question) =>
      question.status === 'pending' &&
      (queue.cardId
        ? question.cardId === queue.cardId
        : question.threadId === queue.threadId || question.sourceThreadId === queue.threadId),
  )?.question;

/**
 * The keyboard and menu moves for the item at `index` of the whole ordered list `visible`, each
 * absent when impossible. `head` is the first movable index: an active item stays at the head and
 * is never a destination (the daemon rejects it). `move(beforeId)` makes the handler that places
 * the item before that id, or last for null. Compute over the full list: over a shown subset, Down
 * on the next-to-last shown row would send it to the end of the whole line, and the last shown
 * row would be offered no Down at all.
 */
export const queueMoves = <T extends { id: string }>(
  visible: readonly T[],
  index: number,
  head: number,
  move: (beforeId: string | null) => () => void,
): QueueMoves => {
  const first = visible[head];
  const last = visible.length - 1;
  return {
    up: index > head ? move(visible[index - 1]?.id ?? null) : undefined,
    down: index < last ? move(visible[index + 2]?.id ?? null) : undefined,
    makeNext: index > head && first ? move(first.id) : undefined,
    toEnd: index < last ? move(null) : undefined,
  };
};

/**
 * Saves a new place in the workspace's waiting line: `id` goes before `beforeId`, or last for null.
 * Queue's lists and Home's Up next both reorder through it, so neither spells the endpoint.
 * Reordering never interrupts work.
 */
export const queueMove = (action: Action) => (id: string, beforeId: string | null) =>
  action(`/queue/${encodeURIComponent(id)}`, 'PUT', { action: 'move', beforeId });
