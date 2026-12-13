import { GitBranch, PanelRight, Plus } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import type { ProfileSectionProps } from '@/components/ProfileView/types.ts';

export const NoteTools = ({ controller, workspace, tree }: ProfileSectionProps) => {
  const preview = useWorkspaceStore((state) => !!state.profileSources.preview);
  const waiting = controller.sourceController.proposals.length + Number(preview);
  const blank = !controller.activeId && !controller.data.profile.length;
  const browse = !controller.activeId && !workspace.explorerVisible;
  return (
    <div className="thread-pref-tools thread-note-tools">
      {!blank && (controller.activeId || workspace.explorerVisible) && (
        <p className="thread-pref-summary">
          Your crew uses these notes to support application claims.
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => controller.setSourcesOpen(true)}
        aria-haspopup="dialog"
        aria-label={waiting ? `Sources, ${waiting} waiting for review` : undefined}
      >
        <GitBranch /> {blank && !waiting ? 'Import from GitHub or Drive' : 'Sources'}
        {waiting ? <span className="profile-review-count">{waiting}</span> : null}
      </Button>
      {controller.activeId && !workspace.explorerVisible && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={controller.working}
          title={`New note in ${tree.selectedFolder || 'your profile folder'}`}
          onClick={() => workspace.createNote(tree.selectedFolder)}
        >
          <Plus /> New note
        </Button>
      )}
      <Button
        type="button"
        size={browse ? 'sm' : 'icon-sm'}
        variant="ghost"
        className="profile-explorer-toggle"
        aria-label={
          browse
            ? undefined
            : workspace.explorerVisible
              ? 'Hide notes explorer'
              : 'Show notes explorer'
        }
        aria-expanded={workspace.explorerVisible}
        aria-controls="profile-explorer"
        onClick={workspace.toggleExplorer}
      >
        <PanelRight /> {browse && 'Browse notes'}
      </Button>
    </div>
  );
};
