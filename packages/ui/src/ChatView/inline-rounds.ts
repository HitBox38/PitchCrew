import { delegationRoundLifecycle } from '@pitchcrew/core/lifecycles';
import type { DelegationRound, Snapshot, TranscriptItem } from '@pitchcrew/core';

export type TranscriptTimelineEntry =
  | { kind: 'entry'; item: TranscriptItem; index: number }
  | { kind: 'round'; round: DelegationRound };

/**
 * Thread-local delegation rounds that belong inside the visible transcript window:
 * unsettled rounds appear on the newest page; settled rounds use their indexed page placement.
 */
export const visibleInlineRounds = (
  { delegationRounds: rounds }: Pick<Snapshot, 'delegationRounds'>,
  thread: string,
  roundIds: readonly string[] | undefined,
  newest: boolean,
): DelegationRound[] => {
  if (!rounds?.length) return [];
  const placed = new Set(roundIds);
  return rounds.filter(
    (round) =>
      round.threadId === thread &&
      (delegationRoundLifecycle.is('settled', round.status) ? placed.has(round.id) : newest),
  );
};

/** Chronologically merges visible inline rounds into transcript entries without reordering items. */
export const interleaveRounds = (
  items: readonly TranscriptItem[],
  rounds: readonly DelegationRound[],
): TranscriptTimelineEntry[] => {
  if (!rounds.length) return items.map((item, index) => ({ kind: 'entry', item, index }));
  const sorted = [...rounds].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const timeline: TranscriptTimelineEntry[] = [];
  let cursor = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    while (cursor < sorted.length && sorted[cursor]!.createdAt < item.createdAt) {
      timeline.push({ kind: 'round', round: sorted[cursor]! });
      cursor += 1;
    }
    timeline.push({ kind: 'entry', item, index });
  }
  while (cursor < sorted.length) {
    timeline.push({ kind: 'round', round: sorted[cursor]! });
    cursor += 1;
  }
  return timeline;
};
