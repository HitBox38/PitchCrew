import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import type { ComponentType } from 'react';

const Threads = retryableLazy(() => import('@/ThreadWorkspace/ThreadRoute.tsx'), 'ThreadRoute');

// Keep the router's match context, validation, blockers, errors and chunk preloading in both layouts.
export const workspaceRoute = (Classic: ComponentType & { preload: () => Promise<void> }) => {
  const Page = () =>
    useDevicePreferences((state) => state.threadWorkspace) ? <Threads /> : <Classic />;
  Page.preload = () =>
    (useDevicePreferences.getState().threadWorkspace ? Threads : Classic).preload();
  return Page;
};
