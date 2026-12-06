import { AccordionSection } from '@pitchcrew/design-system/accordion';
import { RefreshCw } from 'lucide-react';
import type { Card } from '@pitchcrew/core';
import type { CardDetailsModel } from '../types.ts';
import { packetFitState } from '../packet-fit.ts';
import { keyedItems } from '@/lib/list-keys.ts';
import { PendingButton } from './PendingButton.tsx';

const PacketFitDetails = ({ rated }: { rated: NonNullable<Card['packetFit']> }) => (
  <>
    <ul className="feedback">
      {keyedItems(rated.reasons, (reason) => reason).map(({ item, key }) => (
        <li key={key}>{item}</li>
      ))}
    </ul>
    {rated.fitReasons.length ? (
      <AccordionSection heading="Candidate fit reassessment">
        <ul className="feedback">
          {keyedItems(rated.fitReasons, (reason) => reason).map(({ item, key }) => (
            <li key={key}>{item}</li>
          ))}
        </ul>
      </AccordionSection>
    ) : null}
  </>
);

export const PacketFit = ({ model }: { model: CardDetailsModel }) => {
  const { card } = model;
  const { roleId, queued, disabled, meta } = packetFitState(model);
  const rated = card.packetFit;
  return (
    <section className="detail-packet-fit" aria-label="Packet match to job">
      {/* The rating's meaning travels with its name, as the header's Fit does. */}
      <h3 title="How well this exact packet answers the brief. Separate from your fit; it doesn’t approve the packet.">
        Packet match{' '}
        {rated ? <strong>{rated.score}</strong> : <span className="detail-aside">Not rated</span>}{' '}
        {rated ? (
          <span className="detail-aside">
            Rated {new Date(rated.evaluatedAt).toLocaleDateString()}
          </span>
        ) : null}
      </h3>
      {rated ? <PacketFitDetails rated={rated} /> : null}
      <div className="detail-inline-actions">
        <PendingButton
          variant="ghost"
          size="sm"
          disabled={disabled}
          icon={<RefreshCw size={14} />}
          perform={() =>
            model.act(
              '/queue/actions',
              { cardId: card.id, roleId, action: 'reevaluate' },
              'Packet reevaluation queued',
            )
          }
        >
          {queued ? 'Reevaluation queued' : 'Reevaluate with packet'}
        </PendingButton>
      </div>
      <p className="detail-run-meta">{meta}</p>
    </section>
  );
};
