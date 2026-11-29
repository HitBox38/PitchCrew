import { ContextMenu, ContextMenuTrigger } from '@pitchcrew/design-system/context-menu';
import { DropdownMenu } from '@pitchcrew/design-system/dropdown-menu';
import type { ComponentProps } from 'react';
import { JobMenuPopup } from './components/JobMenuPopup.tsx';
import { useJobMenuTarget } from './hooks/useJobMenuTarget.ts';
import { onJob, openKeyboardContext } from './context-events.ts';
import type { JobActionsMenuProps } from './types.ts';

type BoardJobMenusProps = Omit<JobActionsMenuProps, 'card'> & ComponentProps<'div'>;

/** The visible cards share two menu roots. Only an opened menu resolves the job's actions. */
export const BoardJobMenus = ({
  data,
  disabled,
  openCard,
  moveJob,
  requestDelete,
  children,
  ...surface
}: BoardJobMenusProps) => {
  const context = useJobMenuTarget(data);
  const dropdown = useJobMenuTarget(data);
  const props = { data, disabled, openCard, moveJob, requestDelete };
  return (
    <ContextMenu {...context.root} disabled={disabled}>
      <ContextMenuTrigger
        render={(trigger) => (
          <div
            {...trigger}
            {...surface}
            onContextMenu={onJob(trigger.onContextMenu)}
            onTouchStart={onJob(trigger.onTouchStart)}
          />
        )}
        onKeyDown={disabled ? undefined : openKeyboardContext}
      >
        <DropdownMenu {...dropdown.root}>
          {children}
          {dropdown.card && <JobMenuPopup {...props} card={dropdown.card} focus={dropdown.focus} />}
        </DropdownMenu>
      </ContextMenuTrigger>
      {context.card && (
        <JobMenuPopup {...props} card={context.card} focus={context.focus} context />
      )}
    </ContextMenu>
  );
};
