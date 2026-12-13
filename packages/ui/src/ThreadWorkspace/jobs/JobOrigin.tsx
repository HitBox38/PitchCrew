import type { ReactNode } from 'react';
import type { Card } from '@pitchcrew/core';
import { timeAgo } from '@/lib/time.ts';
import './origin.css';

// Only the first page gets the job's creation marker. Conversation activity starts later.
export const JobOrigin = ({ card, children }: { card: Card; children?: ReactNode }) => (
  <div className="tw-job-origin">
    <div className="tw-added">
      <span>Added {card.company}</span>
      {children && <time dateTime={card.createdAt}>{timeAgo(card.createdAt)}</time>}
    </div>
    {children}
  </div>
);
