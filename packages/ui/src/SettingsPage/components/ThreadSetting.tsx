import { useEffect } from 'react';
import { Switch } from '@pitchcrew/design-system/switch';
import { useDevicePreferences, threadWorkspaceKey } from '@/lib/device-preferences.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { SettingRow } from './SettingRow.tsx';

// Only an explicit switch requests focus. The other layout can mount after a lazy import.
let pending: { enabled: boolean; href: string; entry?: string } | undefined;

const restoreSwitch = () => {
  const request = pending;
  if (!request) return;
  // Let the first frame reveal any existing Settings URL anchor before returning to the switch.
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      if (pending !== request) return;
      pending = undefined;
      if (
        request.enabled !== useDevicePreferences.getState().threadWorkspace ||
        request.href !== window.location.href ||
        request.entry !== window.history.state?.__TSR_key ||
        (document.activeElement !== document.body &&
          !document.activeElement?.hasAttribute('data-setting-target'))
      )
        return;
      document.getElementById('thread-workspace')?.focus();
    });
  });
  return () => cancelAnimationFrame(frame);
};

export const ThreadSetting = () => {
  const enabled = useDevicePreferences((state) => state.threadWorkspace);
  useEffect(restoreSwitch, []);
  const toggle = (next: boolean) => {
    pending = { enabled: next, href: window.location.href, entry: window.history.state?.__TSR_key };
    useDevicePreferences.getState().setThreadWorkspace(next);
    try {
      if (localStorage.getItem(threadWorkspaceKey) === String(next)) return;
    } catch {
      // Switching workspaces unmounts the usual settings save observer.
    }
    useWorkspaceStore
      .getState()
      .setToast('Layout changed for this session. Device storage is unavailable.', 'error');
  };
  return (
    <SettingRow
      id="thread-workspace"
      title="Thread workspace"
      description="Experimental. Open each job as a thread. Turn off to return to the classic layout."
    >
      <Switch
        nativeButton
        render={<button type="button" aria-labelledby="thread-workspace-label" />}
        id="thread-workspace"
        aria-describedby="thread-workspace-description"
        checked={enabled}
        onCheckedChange={toggle}
      />
    </SettingRow>
  );
};
