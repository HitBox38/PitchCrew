import type { LucideIcon } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@pitchcrew/design-system/tooltip';
import { cn } from '@pitchcrew/design-system/utils';

export const ThreadIcon = ({
  icon: Icon,
  label,
  active,
  onClick,
  hint,
  disabled,
  className,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
  hint?: string;
  disabled?: boolean;
  className?: string;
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
          className={cn('tw-icon', className)}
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
