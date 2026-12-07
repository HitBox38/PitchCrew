import { documentStyleLabels } from '@pitchcrew/core/document-styles';
import { Button } from '@pitchcrew/design-system/button';
import { useState } from 'react';
import { StyleDialog } from './StyleDialog.tsx';
import type { DocumentStyleControlProps } from './useStyleDialog.ts';

export const DocumentStyleControl = (props: DocumentStyleControlProps) => {
  const [open, setOpen] = useState(false);
  const { card, writer, offer } = props;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {offer ? (
        <p className="quiet">{writer ?? 'Writer'} suggests starting with Compact sans-serif.</p>
      ) : card.documentStyle ? (
        <p className="quiet">{documentStyleLabels[card.documentStyle.style]}</p>
      ) : null}
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Compare PDF styles
      </Button>
      {open ? <StyleDialog key={card.id} {...props} close={() => setOpen(false)} /> : null}
    </div>
  );
};
