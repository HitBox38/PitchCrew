import type { Card } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { DropdownMenuTrigger } from '@pitchcrew/design-system/dropdown-menu';
import { MoreHorizontal } from 'lucide-react';

export const JobMenuTrigger = ({ card, disabled }: { card: Card; disabled: boolean }) => (
  <DropdownMenuTrigger
    render={<Button variant="ghost" size="icon-sm" className="job-actions-trigger" />}
    aria-label={`Actions for ${card.title} at ${card.company}`}
    disabled={disabled}
    onPointerDown={(event) => event.stopPropagation()}
  >
    <MoreHorizontal size={16} />
  </DropdownMenuTrigger>
);
