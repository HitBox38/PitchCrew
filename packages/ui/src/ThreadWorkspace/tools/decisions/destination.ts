import type { Snapshot } from '@pitchcrew/core';
import type { AttentionItem } from '@/lib/attention.ts';
import { approvalRequests } from '@/components/InboxView/helpers.ts';

// The former pending list used a synthetic brief id. Verification, unlike the
// packet decision that links to it, belongs to the exact submission attempt.
export const decisionDestination = (
  id: string | undefined,
  data: Snapshot,
  items: readonly AttentionItem[],
) => {
  if (!id) return { to: '/' as const, search: {} };
  const request = items.find((item) =>
    item.kind === 'brief'
      ? id === 'brief-' + item.entityId
      : ['browser', 'question', 'packet'].includes(item.kind) && item.entityId === id,
  );
  if (request) return { to: '/' as const, search: { item: request.key } };
  const liveCard = (cardId: string) => data.cards.find((c) => !c.deletedAt && c.id === cardId);
  const brief = id.startsWith('brief-') && liveCard(id.slice(6));
  if (brief) return { to: '/' as const, search: { job: brief.id } };
  const packet = data.approvals.find((item) => item.id === id);
  const card = packet && liveCard(packet.cardId);
  // Changing the recorded job stage cannot settle an uncertain submission.
  const attempt = card?.submissionAttempts?.find(
    (a) => a.exportApprovalId === id && a.status === 'uncertain',
  );
  if (attempt) return { to: '/' as const, search: { item: 'verify:' + attempt.id } };
  const prior = approvalRequests(data, 'history').find((item) => item.approval.id === id);
  if (prior)
    return { to: '/inbox' as const, search: { view: 'history' as const, entry: prior.key } };
  if (card) return { to: '/' as const, search: { job: card.id } };
  const browser = data.computerApprovals.find((item) => !item.automatic && item.id === id);
  const question = data.userInputs?.find((item) => item.id === id);
  const thread =
    question?.threadId ?? (browser && data.runs.find((run) => run.id === browser.runId)?.threadId);
  if (thread && data.conversations?.some((c) => c.id === thread && !c.deletedAt))
    return { to: '/chat/$thread' as const, params: { thread } };
  if (browser?.cardId && liveCard(browser.cardId))
    return { to: '/' as const, search: { job: browser.cardId } };
  return { to: '/inbox' as const, search: { view: 'history' as const } };
};
