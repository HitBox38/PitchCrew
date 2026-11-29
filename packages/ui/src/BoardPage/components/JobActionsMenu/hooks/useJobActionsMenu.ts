import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { copyText } from '@/lib/clipboard.ts';
import { cancelJobRun, startJobWork } from '../../../api.ts';
import { canDragJob } from '../../../helpers.ts';
import { crewShortcut } from '../helpers.ts';
import type { JobActionsMenuProps, JobMenuFocus } from '../types.ts';

export const useJobActionsMenu = (props: JobActionsMenuProps, focus: JobMenuFocus) => {
  const action = useWorkspaceStore((state) => state.action);
  const navigation = useWorkspaceNavigation();
  const { card, data, disabled, openCard, moveJob } = props;
  const shortcut = crewShortcut(card, data);
  const mutable = canDragJob(card, data) && !disabled;
  const openDetails = () => {
    focus.handOff();
    openCard(card.id);
  };
  const performCrew = () => {
    if (!shortcut || shortcut.reason || disabled) return;
    const kind = shortcut.draft ? 'draft' : card.state === 'lead' ? 'fit' : 'review';
    if (
      !shortcut.runId &&
      data.queue?.queues.some(
        (q) => q.cardId === card.id && q.requests.some((r) => r.boardAction === kind),
      )
    ) {
      navigation.go('queue');
      return;
    }
    if (shortcut.needsBrief) {
      focus.handOff();
      useWorkspaceStore.getState().openCard(card.id, 'application');
      useWorkspaceStore
        .getState()
        .setToast('Prepare and review the application brief in job details.');
      return;
    }
    const request = shortcut.runId
      ? cancelJobRun(action, shortcut.runId)
      : shortcut.roleId
        ? startJobWork(action, card.id, shortcut.roleId, !!shortcut.draft)
        : null;
    void request?.catch(() => {});
  };
  return {
    shortcut,
    mutable,
    performCrew,
    finalFocus: focus.restore,
    openDetails,
    requestDelete: () => {
      focus.handOff();
      props.requestDelete(card.id);
    },
    move: (state: Parameters<typeof moveJob>[1]) => {
      focus.handOff();
      void moveJob(card.id, state);
    },
    copyLink: () => copyText(card.url, 'Job posting link copied'),
  };
};
