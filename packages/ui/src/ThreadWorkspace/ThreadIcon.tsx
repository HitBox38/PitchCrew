import type { LucideIcon } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@pitchcrew/design-system/tooltip';

export const ThreadIcon = ({
  icon: Icon,
  label,
  active,
  onClick,
  hint,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
  hint?: string;
  disabled?: boolean;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          aria-pressed={active}
          className="tw-icon"
          onClick={onClick}
        />
      }
    >
      <Icon aria-hidden="true" size={16} />
    </TooltipTrigger>
    <TooltipContent>
      {label}
      {hint && <kbd> {hint}</kbd>}
    </TooltipContent>
  </Tooltip>
);
