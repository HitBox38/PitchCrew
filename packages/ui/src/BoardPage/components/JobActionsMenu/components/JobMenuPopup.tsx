import { ContextMenuContent } from '@pitchcrew/design-system/context-menu';
import { DropdownMenuContent } from '@pitchcrew/design-system/dropdown-menu';
import { useJobActionsMenu } from '../hooks/useJobActionsMenu.ts';
import type { JobActionsMenuProps, JobMenuFocus } from '../types.ts';
import { JobMenuItems } from './JobMenuItems.tsx';

export const JobMenuPopup = ({
  context = false,
  focus,
  ...props
}: JobActionsMenuProps & { context?: boolean; focus: JobMenuFocus }) => {
  const model = useJobActionsMenu(props, focus);
  const items = (
    <JobMenuItems card={props.card} disabled={props.disabled} model={model} context={context} />
  );
  return context ? (
    <ContextMenuContent
      className="min-w-56"
      aria-label="Job actions"
      finalFocus={() =>
        model.finalFocus() &&
        (document
          .getElementById(`board-job-${props.card.id}`)
          ?.querySelector<HTMLButtonElement>('.clay-job-card, .tw-job-open') ??
          true)
      }
    >
      {items}
    </ContextMenuContent>
  ) : (
    <DropdownMenuContent
      align="end"
      className="min-w-56"
      aria-label="Job actions"
      finalFocus={model.finalFocus}
    >
      {items}
    </DropdownMenuContent>
  );
};
