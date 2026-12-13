import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '@tanstack/react-router';
import type { Conversation, Snapshot } from '@pitchcrew/core';
import { createAppRouter } from '@/router.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}));
// Exercise redirects and validation without importing the actual screens.
vi.mock('@/lib/retryable-lazy.ts', () => ({
  retryableLazy: () => Object.assign(() => null, { preload: async () => {} }),
}));

const action = vi.fn();
const role = { id: 'writer', name: 'Writer', enabled: true };
const direct = '7be7e1d4-2d46-4e1c-851f-48218a24f31f';
const group = 'b67b6633-907e-4266-b931-60420e391cc4';
const chat = (id: string, overrides: Partial<Conversation> = {}) =>
  ({
    id,
    kind: 'direct',
    updatedAt: '2026-01-10',
    participants: [role.id],
    ...overrides,
  }) as Conversation;
const excluded = [
  chat('job', { cardId: 'job' }),
  chat('crew', { kind: 'history' }),
  chat('dm', { kind: 'agent_dm' }),
  chat('schedule', { kind: 'routine' }),
  chat('archive', { archived: true }),
  chat('removed', { deletedAt: '2026-01-11' }),
];
const choices = [
  ...excluded,
  chat(group, { kind: 'group', participants: ['scout', 'writer'], updatedAt: '2026-01-08' }),
  chat('earlier', { updatedAt: '2026-01-02' }),
  chat(direct, { updatedAt: '2026-01-05' }),
];
const load = (conversations: Conversation[]) => {
  useWorkspaceStore.setState({ data: { roles: [role], conversations } as Snapshot, action });
};
const visit = async (path: string) => {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history, () => useWorkspaceStore.getState().data?.roles);
  router.update({ isServer: false, origin: 'http://127.0.0.1', context: router.options.context });
  await router.load();
  expect(history.length).toBe(1);
  return router.state.location;
};
beforeEach(() => {
  useDevicePreferences.setState({ threadWorkspace: true });
  vi.clearAllMocks();
});
afterEach(() => {
  useDevicePreferences.setState(useDevicePreferences.getInitialState());
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
});

it.each([{ archived: true }, { deletedAt: '2026-01-10' }])(
  'role chat skips the legacy conversation with %o and keeps exact links intact',
  async (state) => {
    load([chat(role.id, state), ...choices]);
    const { openRoleChat, openChat } = useWorkspaceNavigation();
    await openRoleChat(role.id);
    expect(navigate).toHaveBeenLastCalledWith({ to: '/chat/$thread', params: { thread: direct } });
    await openChat(role.id);
    expect(navigate).toHaveBeenLastCalledWith({ to: '/chat/$thread', params: { thread: role.id } });
    expect((await visit('/chat/writer?run=exact')).href).toBe('/chat/writer?run=exact');
    expect(action).not.toHaveBeenCalled();
  },
);

it('defaults to the most recent standalone conversation without creating any records', async () => {
  load(choices);
  expect((await visit('/chat')).pathname).toBe('/chat/' + group);
  expect(action).not.toHaveBeenCalled();
});

it('uses a local draft when no eligible conversation exists', async () => {
  load(excluded);
  expect((await visit('/chat')).href).toBe('/?draft=true');
  await useWorkspaceNavigation().openRoleChat(role.id);
  expect(navigate).toHaveBeenCalledWith({ to: '/', search: { draft: true, agent: role.id } });
  expect(action).not.toHaveBeenCalled();
});

it('retains the classic role redirect and first-chat creation when switched off', async () => {
  useDevicePreferences.setState({ threadWorkspace: false });
  load([]);
  expect((await visit('/chat')).pathname).toBe('/chat/writer');
  action.mockResolvedValueOnce(chat(direct));
  await useWorkspaceNavigation().openRoleChat(role.id);
  expect(action).toHaveBeenCalledWith('/conversations', 'POST', {
    title: 'Writer chat',
    participants: ['writer'],
  });
  expect(navigate).toHaveBeenCalledWith({ to: '/chat/$thread', params: { thread: direct } });
});
