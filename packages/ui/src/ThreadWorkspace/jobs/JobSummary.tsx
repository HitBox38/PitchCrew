import { JobLinks } from './JobLinks.tsx';
import type { Card } from '@pitchcrew/core';
import { queueStateLabels } from '@/lib/work-queue.ts';
import { stateLabels } from '@/lib/labels.ts';
import { useThreadFrame } from '../context.ts';

export const JobSummary = ({ card }: { card: Card }) => {
  const {
    app: { data },
    current,
  } = useThreadFrame();
  const queue = data.queue?.queues.find((q) => q.cardId === card.id);
  const held =
    queue &&
    current?.asks.some(
      (ask) => ask.kind === 'browser' && ask.holdsSlot && ask.queueId === queue.id,
    );
  const rows = [
    ['Stage', stateLabels[card.state]],
    ['Location', card.location],
    ['Salary', card.salary],
    ['Fit', card.fit ?? 'Not scored'],
    ['Packet match', card.packetFit?.score],
    [
      'Application',
      card.packet ? 'Packet prepared' : card.applicationContext ? 'Brief saved' : 'Not drafted',
    ],
    ['Queue', held ? 'Awaiting approval · Holding a slot' : queue && queueStateLabels[queue.state]],
    ['Needs you', current?.asks.length || undefined],
  ] as const;
  return (
    <aside aria-label="Thread details" className="tw-details">
      <div>
        <h2>Thread details</h2>
        <dl className="tw-facts">
          {rows.map(([label, value]) =>
            value != null && value !== '' ? (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
        <div className="tw-job-links">
          <JobLinks card={card} />
        </div>
      </div>
    </aside>
  );
};
