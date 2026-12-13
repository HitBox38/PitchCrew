import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import type { QueueReadyEntry, QueueWorkingEntry } from '@/QueuePage/types.ts';
import { headPreview, placeLabel } from '@/QueuePage/helpers.ts';
import { roleName } from '@/lib/run-labels.ts';

export const queueNote = (
  queue: WorkQueueView,
  data: Snapshot,
  place?: QueueReadyEntry['place'],
) => {
  const first = headPreview(queue, data);
  const position =
    place !== undefined
      ? placeLabel(place)
      : queue.pauseKind === 'user' || !queue.pauseKind
        ? 'Paused by you'
        : queue.reason || 'Paused';
  return [position, first?.agent, first?.chain ?? first?.label].filter(Boolean).join(' · ');
};

export const liveNote = ({ queue, runs, reserved }: QueueWorkingEntry, data: Snapshot) => {
  const lead = runs[0] ?? reserved;
  const status = queue.paused ? 'Pauses after current work' : queue.reason;
  const who = lead && roleName(data, lead.roleId);
  const progress = runs.length
    ? who
    : reserved
      ? who + ' · Slot reserved for deep review'
      : 'Starting';
  return [progress, status].filter(Boolean).join(' · ');
};
