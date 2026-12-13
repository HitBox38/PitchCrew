import type { RouterHistory } from '@tanstack/react-router';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  redirect,
} from '@tanstack/react-router';
import { validateActivitySearch } from './ActivityPage/helpers.ts';
import { validateInsightsSearch } from './InsightsPage/helpers.ts';
import { validateSettingsSearch } from './SettingsPage/helpers.ts';
import { NotFoundPage } from './components/NotFoundPage/index.tsx';
import { RouteLoadError } from './LoadRecovery/index.tsx';
import { retryableLazy } from './lib/retryable-lazy.ts';
import { WorkspaceLoading } from './App/components/WorkspaceLoading.tsx';
import { workspaceRoute } from './App/workspace-route.tsx';
import { useDevicePreferences } from './lib/device-preferences.ts';
import { useWorkspaceStore } from './WorkspaceStore/index.ts';
import { chatDestination } from './lib/chat-destination.ts';
import { ChatIndex } from './ThreadWorkspace/ChatIndex.tsx';
import type { Role } from '@pitchcrew/core';
import type { View } from './navigation.ts';
import {
  isChatThread,
  validateChatSearch,
  validateHomeSearch,
  validateInboxSearch,
  validatePipelineSearch,
  validateSkillSearch,
  validateUpdateSearch,
} from './navigation.ts';

// Both browser and Electron render from the daemon's HTTP origin.
// Tests provide memory history to exercise the same route tree without a DOM.
export const createAppRouter = (
  history?: RouterHistory,
  getRoles: () => Role[] | undefined = () => undefined,
) => {
  // Failed pages keep the workspace shell and offer explicit recovery instead of the raw default.
  return createRouter({
    routeTree,
    history,
    context: { getRoles },
    defaultErrorComponent: RouteLoadError,
  });
};

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    view?: View;
  }
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

const rootRoute = createRootRouteWithContext<{ getRoles: () => Role[] | undefined }>()({
  component: retryableLazy(() => import('@/App/index.tsx'), 'App'),
  pendingComponent: WorkspaceLoading,
  notFoundComponent: NotFoundPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  staticData: { view: 'home' },
  validateSearch: validateHomeSearch,
  component: workspaceRoute(retryableLazy(() => import('@/HomePage/index.tsx'), 'HomePage')),
});
const pipelineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pipeline',
  staticData: { view: 'pipeline' },
  validateSearch: validatePipelineSearch,
  component: workspaceRoute(retryableLazy(() => import('@/BoardPage/index.tsx'), 'BoardPage')),
});
const queueRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/queue',
  staticData: { view: 'queue' },
  component: workspaceRoute(retryableLazy(() => import('@/QueuePage/index.tsx'), 'QueuePage')),
});
const crewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/crew',
  validateSearch: validateUpdateSearch,
  staticData: { view: 'crew' },
  component: workspaceRoute(retryableLazy(() => import('@/CrewPage/index.tsx'), 'CrewPage')),
});
const chatIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chat',
  staticData: { view: 'chat' },
  component: ChatIndex,
  beforeLoad: ({ context }) => {
    if (useDevicePreferences.getState().threadWorkspace) {
      const { data } = useWorkspaceStore.getState();
      if (!data) return;
      throw redirect({ ...chatDestination(data.conversations), replace: true });
    }
    throw redirect({
      to: '/chat/$thread',
      params: {
        thread:
          context.getRoles()?.find((role) => role.enabled && !role.retiredAt)?.id ??
          (context.getRoles() ? 'crew' : 'scout'),
      },
      replace: true,
    });
  },
});
const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chat/$thread',
  validateSearch: validateChatSearch,
  staticData: { view: 'chat' },
  beforeLoad: ({ params, context }) => {
    if (!isChatThread(params.thread)) throw notFound();
    const roles = context.getRoles();
    if (
      roles &&
      params.thread !== 'crew' &&
      !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(params.thread) &&
      !roles.some((role) => role.id === params.thread)
    )
      throw notFound();
  },
  component: workspaceRoute(
    retryableLazy(() => import('@/pages/components/ChatPage.tsx'), 'ChatPage'),
  ),
});
const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inbox',
  staticData: { view: 'inbox' },
  validateSearch: validateInboxSearch,
  component: workspaceRoute(
    retryableLazy(() => import('@/pages/components/InboxPage.tsx'), 'InboxPage'),
  ),
});
const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile',
  staticData: { view: 'profile' },
  component: workspaceRoute(
    retryableLazy(() => import('@/pages/components/ProfilePage.tsx'), 'ProfilePage'),
  ),
});
const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skills',
  staticData: { view: 'skills' },
  validateSearch: validateSkillSearch,
  component: workspaceRoute(
    retryableLazy(() => import('@/pages/components/SkillsPage.tsx'), 'SkillsPage'),
  ),
});
const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activity',
  staticData: { view: 'activity' },
  validateSearch: validateActivitySearch,
  component: workspaceRoute(
    retryableLazy(() => import('@/ActivityPage/index.tsx'), 'ActivityPage'),
  ),
});
const routinesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/routines',
  staticData: { view: 'routines' },
  component: workspaceRoute(
    retryableLazy(() => import('@/RoutinesPage/index.tsx'), 'RoutinesPage'),
  ),
});

const insightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/insights',
  staticData: { view: 'insights' },
  validateSearch: validateInsightsSearch,
  component: workspaceRoute(
    retryableLazy(() => import('@/InsightsPage/index.tsx'), 'InsightsPage'),
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  staticData: { view: 'settings' },
  validateSearch: validateSettingsSearch,
  component: workspaceRoute(
    retryableLazy(() => import('@/SettingsPage/index.tsx'), 'SettingsPage'),
  ),
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  pipelineRoute,
  queueRoute,
  crewRoute,
  chatIndexRoute,
  chatRoute,
  inboxRoute,
  profileRoute,
  skillsRoute,
  routinesRoute,
  insightsRoute,
  activityRoute,
  settingsRoute,
]);
