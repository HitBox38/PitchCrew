import type { Card } from '@pitchcrew/core';

/** A job chat leads with its job on a single header line: company and role. */
export const ClayJobTitle = ({ card }: { card: Card }) => (
  <div className="clay-job-title">
    <h1 title={`${card.company} · ${card.title}`}>
      <strong>{card.company}</strong> <span>· {card.title}</span>
    </h1>
  </div>
);
