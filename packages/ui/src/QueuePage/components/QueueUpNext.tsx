import type { Snapshot } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { queueMove } from '../helpers.ts';
import { QueueList } from './QueueList.tsx';
import { QueueReadyCard } from './QueueReadyCard.tsx';
import { QueueSection } from './QueueSection.tsx';
import type { QueueReadyEntry } from '../types.ts';

/** Single-column ordered waiting line of eligible queues; never a 2-column gallery. */
export const QueueUpNext = ({ items, data }: { items: QueueReadyEntry[]; data: Snapshot }) => {
  const action = useWorkspaceStore((state) => state.action);
  const commit = queueMove(action);
  const rows = items.map((entry) => ({ id: entry.queue.id, entry }));
  return (
    <QueueSection title="Up next" count={items.length} empty="Nothing is waiting for a slot.">
      {rows.length ? (
        <QueueList
          items={rows}
          group="Workspace waiting order"
          label="Workspace waiting order"
          className="queue-stack ui-tray"
          labelOf={({ entry }) => entry.queue.title}
          movable={({ entry }) => entry.place !== 'checking'}
          commit={commit}
          render={({ entry }, handle, moves) => (
            <QueueReadyCard entry={entry} data={data} handle={handle} moves={moves} />
          )}
        />
      ) : null}
    </QueueSection>
  );
};
