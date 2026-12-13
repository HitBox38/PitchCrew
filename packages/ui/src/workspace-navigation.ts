import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { chatDestination } from '@/lib/chat-destination.ts';
import { useNavigate } from '@tanstack/react-router';
import type { ChatThread, View } from './navigation.ts';
import { viewPaths } from './navigation.ts';
import type { Conversation, RoleId } from '@pitchcrew/core';

export const useWorkspaceNavigation = () => {
  const navigate = useNavigate();
  const openChat = async (thread: ChatThread) => {
    const state = useWorkspaceStore.getState();
    const role = state.data?.roles.find((item) => item.id === thread);
    if (
      !useDevicePreferences.getState().threadWorkspace &&
      role &&
      state.data?.conversations &&
      !state.data.conversations.some((item) => item.id === thread)
    ) {
      if (state.working) return;
      try {
        const existing = state.data.conversations.find(
          (item) =>
            item.kind === 'direct' &&
            item.participants.length === 1 &&
            item.participants[0] === thread &&
            !item.archived,
        );
        const next =
          existing ??
          ((await state.action('/conversations', 'POST', {
            title: `${role.name} chat`,
            participants: [thread],
          })) as Conversation);
        thread = next.id;
      } catch {
        // The workspace action displays the error.
        return;
      }
    }
    await navigate({ to: '/chat/$thread', params: { thread } });
    state.setSelectedId(null);
  };
  return {
    go: (view: View) => {
      void navigate({ to: viewPaths[view] });
      useWorkspaceStore.getState().setSelectedId(null);
    },
    openChat,
    // A legacy conversation id may be the same as its role id, even after it is archived.
    openRoleChat: async (roleId: RoleId) => {
      if (!useDevicePreferences.getState().threadWorkspace) return openChat(roleId);
      const state = useWorkspaceStore.getState();
      await navigate(chatDestination(state.data?.conversations, roleId));
      state.setSelectedId(null);
    },
  };
};
