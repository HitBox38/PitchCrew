import type { Card } from '@pitchcrew/core';
import type { ReactNode } from 'react';
import type { ApplicationBriefReviewProps } from '../types.ts';
import { BriefActions } from './BriefActions.tsx';
import { BriefTools } from './BriefTools.tsx';
import { ConfirmBrief } from './ConfirmBrief.tsx';

export const BriefFooter = ({
  card,
  model,
  compare,
  dockWrites,
  showFallbackActions,
}: {
  card: Card;
  model: ApplicationBriefReviewProps['model'];
  compare: ReactNode;
  dockWrites?: boolean;
  showFallbackActions: boolean;
}) => (
  <>
    {model.editing ? (
      <ConfirmBrief model={model} />
    ) : (
      <BriefTools model={model} card={card} compare={compare} dockWrites={dockWrites} />
    )}
    {showFallbackActions ? <BriefActions model={model} card={card} /> : null}
  </>
);
