import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { questionPreview } from '@/lib/question-preview.ts';
import { classifyQueues } from '@/QueuePage/classify.ts';
import type { QueueWorkingEntry } from '@/QueuePage/types.ts';

export type ApprovalQueue = QueueWorkingEntry & { approvals: AttentionItem[] };

// Browser decisions hold the queue's existing slot. Separate blocked runs for display
// without losing other agents that are still executing in the same queue.
export const threadQueues = (data: Snapshot, items: readonly AttentionItem[]) => {
  const classified = classifyQueues(data);
  const needsYou = classified.needsYou.map((entry) => {
    if (entry.kind !== 'waiting') return entry;
    const input = data.userInputs?.find(
      (ask) =>
        ask.status === 'pending' &&
        ask.threadId === entry.answerThreadId &&
        ask.question === entry.detail,
    );
    return input ? { ...entry, detail: questionPreview(input) } : entry;
  });
  const groups = { ...classified, needsYou };
  const byQueue = new Map<string, AttentionItem[]>();
  const pending = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'browser' || !item.holdsSlot || !item.queueId) continue;
    const asks = byQueue.get(item.queueId) ?? [];
    asks.push(item);
    byQueue.set(item.queueId, asks);
    pending.add(item.entityId);
  }
  const approvals: ApprovalQueue[] = [];
  if (!byQueue.size) return { ...groups, approvals };
  const awaiting = new Set(
    data.computerApprovals.filter((a) => pending.has(a.id)).map((a) => a.runId),
  );
  const working: QueueWorkingEntry[] = [];
  let activeAgents = groups.activeAgents;
  for (const entry of groups.working) {
    const asks = byQueue.get(entry.queue.id);
    if (!asks) {
      working.push(entry);
      continue;
    }
    const runs = entry.runs.filter((run) => !awaiting.has(run.id));
    activeAgents -= entry.runs.length - runs.length;
    approvals.push({ ...entry, runs, approvals: asks });
  }
  return { ...groups, activeAgents, approvals, working };
};
