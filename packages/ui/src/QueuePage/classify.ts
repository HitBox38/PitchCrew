import { deliveryLifecycle } from '@pitchcrew/core/lifecycles';
import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { headStartBlock } from '@/lib/agent-start.ts';
import { attentionItems } from '@/lib/attention.ts';
import { readyLine } from '@/lib/ready-line.ts';
import { executingRuns, queueAnswerThread } from '@/lib/work-queue.ts';
import { pendingQuestionText, subsequentRequests } from './helpers.ts';
import type {
  QueueNeedsEntry,
  QueueNeedsKind,
  QueueReadyEntry,
  QueueSections,
  QueueWorkingEntry,
} from './types.ts';

const needsPriority: Record<QueueNeedsKind, number> = {
  waiting: 0,
  failed: 1,
  interrupted: 2,
  limit: 3,
  blocked: 4,
  start: 5,
};

const failedRequestOf = (queue: WorkQueueView) =>
  queue.requests.find((request) =>
    request.deliveries.some((delivery) => deliveryLifecycle.is('stopped', delivery.status)),
  );

const failedTaskOf = (queue: WorkQueueView) => queue.tasks.find((task) => task.status === 'failed');

// Daemon sets `checkingRuntimes` in `packages/orchestrator/src/crew/queue/projection.ts`.
const isCheckingRuntimes = (queue: WorkQueueView) =>
  typeof queue.checkingRuntimes === 'boolean'
    ? queue.checkingRuntimes
    : queue.state === 'blocked' && queue.reason.startsWith('Checking runtimes');

/**
 * Classifies every workspace queue into four honest sections using the same `readyLine` and
 * `headStartBlock` rules as Home, Pipeline and Crew.
 */
export const classifyQueues = (data: Snapshot): QueueSections => {
  const workspace = data.queue;
  if (!workspace) return { working: [], needsYou: [], upNext: [], paused: [], activeAgents: 0 };
  const items = attentionItems(data);
  const line = readyLine(data, items);
  const lineById = new Map(line.map((entry) => [entry.queue.id, entry]));
  const cardsById = new Map(data.cards.map((card) => [card.id, card]));

  const working: QueueWorkingEntry[] = [];
  const needsYou: QueueNeedsEntry[] = [];
  const upNext: QueueReadyEntry[] = [];
  const paused: WorkQueueView[] = [];
  let activeAgents = 0;

  for (const queue of workspace.queues) {
    const entry = lineById.get(queue.id);
    if (queue.state === 'running' || (queue.state === 'ready' && entry?.holdsSlot)) {
      const runs = executingRuns(queue.runs);
      const reserved = queue.runs.find(
        (run) => run.status === 'running' && run.reviewSeatReservation,
      );
      activeAgents += runs.length;
      working.push({
        queue,
        runs,
        reserved,
        afterRequests: subsequentRequests(queue, true),
        tasks: queue.tasks,
      });
      continue;
    }

    if (queue.state === 'ready') {
      if (entry && entry.place !== 'brief') {
        upNext.push({ queue, place: entry.place });
        continue;
      }
      if (entry?.place === 'brief') {
        needsYou.push({
          queue,
          kind: 'blocked',
          tone: 'ochre',
          detail: queue.reason || 'Confirm the job brief before drafting starts.',
          briefHold: true,
        });
        continue;
      }
      const block = headStartBlock(data, queue);
      if (block) {
        needsYou.push({
          queue,
          kind: 'start',
          tone: 'ochre',
          detail: `Starts ${block.until}.`,
          startBlock: block,
        });
        continue;
      }
      upNext.push({ queue, place: upNext.length + 1 });
      continue;
    }

    if (queue.state === 'waiting') {
      needsYou.push({
        queue,
        kind: 'waiting',
        tone: 'ochre',
        detail: pendingQuestionText(queue, data) || queue.reason || 'An agent needs your answer.',
        answerThreadId: queueAnswerThread(queue, data),
      });
      continue;
    }

    if (queue.pauseKind === 'failed' || queue.pauseKind === 'interrupted') {
      const failedRequest = failedRequestOf(queue);
      const failedTask = failedTaskOf(queue);
      const error =
        failedRequest?.deliveries.find((d) => d.error)?.error ||
        failedTask?.error ||
        queue.reason ||
        (queue.pauseKind === 'failed' ? 'A queued step failed.' : 'Work was interrupted.');
      needsYou.push({
        queue,
        kind: queue.pauseKind,
        tone: queue.pauseKind === 'failed' ? 'rose' : 'ochre',
        detail: error,
        failedRequest,
        failedTask,
      });
      continue;
    }

    if (queue.pauseKind === 'limit' && queue.runtimeHold) {
      needsYou.push({
        queue,
        kind: 'limit',
        tone: 'ochre',
        detail: queue.reason || 'Runtime usage limit reached.',
      });
      continue;
    }

    if (queue.state === 'blocked') {
      if (isCheckingRuntimes(queue)) {
        upNext.push({ queue, place: 'checking' });
        continue;
      }
      const card = queue.cardId ? cardsById.get(queue.cardId) : undefined;
      const canShortlist = Boolean(
        card?.state === 'lead' && queue.requests[0]?.boardAction === 'draft',
      );
      const briefHold = !canShortlist && /\bbrief\b/i.test(queue.reason);
      needsYou.push({
        queue,
        kind: 'blocked',
        tone: 'ochre',
        detail: queue.reason || 'Needs your attention before continuing.',
        canShortlist,
        briefHold,
      });
      continue;
    }

    paused.push(queue);
  }

  needsYou.sort((a, b) => needsPriority[a.kind] - needsPriority[b.kind]);
  return { working, needsYou, upNext, paused, activeAgents };
};
