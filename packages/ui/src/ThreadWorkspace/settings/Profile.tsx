import { useRef, useState } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { DiscardChanges } from '@/components/DiscardChanges/index.tsx';
import { ProfileNotes } from '@/components/ProfileView/components/ProfileNotes.tsx';
import { ProfileNotices } from '@/components/ProfileView/components/ProfileNotices.tsx';
import { ProfileSourcesPanel } from '@/components/ProfileView/components/ProfileSourcesPanel.tsx';
import { ProfileNoteDialogs } from '@/components/ProfileView/components/ProfileNoteDialogs.tsx';
import { ProfileTrashNote } from '@/components/ProfileView/components/ProfileTrashNote.tsx';
import { ProfileCitations } from '@/components/ProfileView/components/ProfileCitations.tsx';
import { useProfileView } from '@/components/ProfileView/hooks/useProfileView.ts';
import { useProfileNotes } from '@/components/ProfileView/hooks/useProfileNotes.ts';
import { useProfileWorkspace } from '@/components/ProfileView/hooks/useProfileWorkspace.ts';
import { useProfileCitations } from '@/components/ProfileView/hooks/useProfileCitations.ts';
import { useNewNoteRequest, useOpenNoteRequest } from '@/lib/new-note.ts';
import { useElementWidth } from '@/hooks/useElementWidth.ts';
import { Note } from './Note.tsx';
import { NoteTools } from './NoteTools.tsx';
import { ExplorerResize } from './ExplorerResize.tsx';
import type { WorkspaceProps } from './types.ts';
import './profile.css';

export const Profile = (props: WorkspaceProps) => {
  const controller = useProfileView(props);
  const tree = useProfileNotes(controller);
  const layout = useProfileWorkspace(controller);
  const [browseEmpty, setBrowseEmpty] = useState(false);
  // Start a blank profile on the writing prompt, keeping folder and recovery tools one click away.
  const blank = !props.data.profile.length && !controller.activeId && !tree.folders.some(Boolean);
  const workspace =
    !blank || browseEmpty
      ? layout
      : {
          ...layout,
          explorerVisible: false,
          toggleExplorer: () => {
            setBrowseEmpty(true);
            if (!layout.explorerVisible) layout.toggleExplorer();
          },
        };
  const citations = useProfileCitations(controller, workspace);
  const model = { controller, tree, workspace, citations };
  const frame = useRef<HTMLDivElement>(null);
  useElementWidth(frame, workspace.setWorkspaceWidth);
  useNewNoteRequest(() => workspace.createNote(tree.selectedFolder));
  useOpenNoteRequest((name, find) => {
    const file = props.data.profile.find((note) => note.name === name);
    if (file) workspace.openNote(file, find);
  });
  const { mobile, explorerVisible, overlay, explorerWidth } = workspace;
  const drawer = overlay && explorerVisible;
  const list = mobile && explorerVisible;
  return (
    <>
      {(controller.activeId || explorerVisible) && <NoteTools {...model} />}
      <ProfileNotices {...controller} />
      <div
        ref={frame}
        className="thread-note-area"
        data-drawer={drawer || undefined}
        data-list={list || undefined}
        style={{ ['--notes-width' as string]: `${explorerWidth}px` }}
      >
        <Note {...model} />
        {citations.rail && <ProfileCitations {...model} />}
        {drawer && (
          <Button
            variant="ghost"
            className="thread-notes-dismiss"
            aria-label="Close notes explorer"
            tabIndex={-1}
            onClick={workspace.closeOverlay}
          />
        )}
        {explorerVisible && !drawer && !list && <ExplorerResize workspace={workspace} />}
        <ProfileNotes {...model} />
        <ProfileTrashNote {...controller} />
      </div>
      <ProfileSourcesPanel {...controller} />
      <ProfileNoteDialogs {...model} />
      <DiscardChanges guard={controller.guard} />
    </>
  );
};
