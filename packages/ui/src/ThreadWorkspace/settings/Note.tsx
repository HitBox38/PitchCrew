import { NoteTools } from './NoteTools.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { Tabs } from '@pitchcrew/design-system/tabs';
import { MarkdownModeSwitch } from '@/components/MarkdownEditor/components/MarkdownModeSwitch.tsx';
import { MarkdownOutline } from '@/components/MarkdownEditor/components/MarkdownOutline.tsx';
import { useMarkdownSaveShortcut } from '@/components/MarkdownEditor/hooks/useMarkdownSaveShortcut.ts';
import { ProfileDocumentTabs } from '@/components/ProfileView/components/ProfileDocumentTabs.tsx';
import { ProfileEditor } from '@/components/ProfileView/components/ProfileEditor.tsx';
import type { ProfileSectionProps } from '@/components/ProfileView/types.ts';
import { useElementWidth } from '@/hooks/useElementWidth.ts';

const ChooseNote = (model: ProfileSectionProps) => {
  const { controller, tree, workspace } = model;
  const fresh = !controller.data.profile.length;
  return (
    <div className="thread-pref-scroll">
      <div className="thread-pref-column">
        <section className="thread-note-start">
          <h2>{fresh ? 'Profile notes' : 'Open a note'}</h2>
          <p>
            {fresh
              ? 'Describe a role, a project or a result. Your crew can quote your notes when drafting.'
              : 'Choose a note in the explorer or start writing a new one.'}
          </p>
          <div className="thread-pref-tools">
            <Button
              type="button"
              size="sm"
              disabled={controller.working}
              onClick={() => workspace.createNote(tree.selectedFolder)}
            >
              Start writing
            </Button>
            {!workspace.explorerVisible && <NoteTools {...model} />}
          </div>
        </section>
      </div>
    </div>
  );
};

export const Note = (model: ProfileSectionProps) => {
  const { controller, workspace } = model;
  const form = useMarkdownSaveShortcut();
  useElementWidth(form, workspace.setSheetWidth);
  return (
    <form
      ref={form}
      className="thread-note"
      data-editing={!!controller.activeId || undefined}
      aria-label={controller.name ? `Note ${controller.name}` : 'Notes'}
      onSubmit={(event) => void controller.save(event)}
    >
      {controller.activeId ? (
        <>
          <div className="thread-note-tabs">
            <Tabs
              className="profile-tabs-host"
              value={controller.activeId}
              onValueChange={(id) => {
                if (typeof id === 'string') workspace.selectNote(id);
              }}
            >
              <ProfileDocumentTabs {...model} />
            </Tabs>
            <div className="profile-tab-tools">
              <MarkdownOutline
                content={controller.content}
                line={workspace.cursor?.line}
                reveal={workspace.revealHeading}
              />
              <MarkdownModeSwitch
                label="Note view"
                value={workspace.mode}
                onChange={workspace.setMode}
                split={workspace.splitRoom}
              />
            </div>
          </div>
          <ProfileEditor {...model} />
        </>
      ) : (
        <ChooseNote {...model} />
      )}
    </form>
  );
};
