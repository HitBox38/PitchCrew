import { useEffect } from 'react';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { RoleSettings } from '@/App/constants.ts';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { DeleteConversationDialog } from '@/ConversationNavigation/components/DeleteConversationDialog.tsx';
import { useThreadFrame } from './context.ts';
import { Welcome } from './Welcome.tsx';

const JobEditor = retryableLazy(() => import('./jobs/JobEditor.tsx'), 'JobEditor');
const ThreadCommands = retryableLazy(() => import('./ThreadCommands.tsx'), 'ThreadCommands');

export const ThreadDialogs = () => {
  const { app, actions, create } = useThreadFrame();
  const { selectedRole, add, setAdd, setRoleId, working, action, data, navigate } = app;
  const requested = useWorkspaceStore((state) => state.creatingConversation);
  useEffect(() => {
    if (!requested) return;
    useWorkspaceStore.getState().setCreatingConversation(false);
    create();
  }, [requested, create]);
  return (
    <>
      {data.onboarding?.status === 'welcome' && <Welcome />}
      {app.paletteOpen && <ThreadCommands />}
      {add && <JobEditor onClose={() => setAdd(false)} />}
      {selectedRole && (
        <RoleSettings
          key={selectedRole.id}
          role={selectedRole}
          data={data}
          action={action}
          working={working}
          onManageSkills={() => {
            void navigate({ to: '/skills', search: { filter: selectedRole.id } });
            setRoleId(null);
          }}
          onClose={() => setRoleId(null)}
        />
      )}
      <DeleteConversationDialog
        conversation={actions.deleting}
        working={working}
        close={actions.close}
        confirm={actions.confirm}
      />
    </>
  );
};
