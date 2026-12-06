import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NativeBrowserIdentity,
  NativeBrowserState,
  NativeBrowserCommand,
  DesktopBrowserBridge,
} from '@pitchcrew/core/native-browser';
import type { BrowserControl } from '../types.ts';
import { browserCommand, browserInput, browserPath } from '../api.ts';
import { api } from '@/api.ts';
import { useNativeShortcuts } from './useNativeShortcuts.ts';
import { useBrowserHistory } from './useBrowserHistory.ts';

declare global {
  interface Window {
    pitchcrewBrowser?: DesktopBrowserBridge;
  }
}
export const useNativeBrowser = (
  roleId: string,
  thread: string,
  identity: NativeBrowserIdentity | undefined,
  enabled: boolean,
  control: BrowserControl,
) => {
  const [owner, setOwner] = useState('');
  const [state, setState] = useState<NativeBrowserState | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const eventRevision = useRef(0);
  useEffect(() => {
    let disposed = false;
    void window.pitchcrewBrowser
      ?.identify()
      .then((id) => {
        if (!disposed) setOwner(id);
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, []);
  const active = !!identity && identity.ownerId === owner;
  const nativeId = identity?.id;
  const { command: runCommand, leaseId, ensure } = control;
  const current = state?.id === nativeId ? state : null;
  const history = useBrowserHistory(roleId, thread, current, !!leaseId);
  useEffect(() => {
    if (!active || !enabled || !nativeId) return;
    return window.pitchcrewBrowser?.subscribeState?.((next) => {
      if (next.id !== nativeId || next.ownerId !== owner) return;
      eventRevision.current++;
      setState((previous) => ({
        ...next,
        ...(previous?.id === nativeId
          ? { dialog: previous.dialog, warning: previous.warning }
          : {}),
      }));
    });
  }, [active, enabled, nativeId, owner]);
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- Cleanup aborts polling, clears the timer, and prevents rescheduling after disposal.
  useEffect(() => {
    if (!active || !enabled || !nativeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const revision = eventRevision.current;
        const next = await api<NativeBrowserState>(
          browserPath(roleId, thread, 'native'),
          'GET',
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          const current = revision === eventRevision.current;
          setState((previous) =>
            current || previous?.id !== next.id
              ? next
              : {
                  ...previous,
                  dialog: next.dialog,
                  warning: next.warning,
                },
          );
        }
      } catch {
        /* A stopped session is refreshed by the session poller. */
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void read(), 400);
      }
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, enabled, nativeId, roleId, thread]);
  const command = useCallback(
    (value: NativeBrowserCommand) =>
      runCommand(async () => {
        // Browsing while the agent is idle takes control on the first page command.
        const lease = await ensure();
        if (!lease) return;
        const revision = eventRevision.current;
        const next = await browserCommand<NativeBrowserState>(roleId, thread, 'native', {
          leaseId: lease,
          command: value,
        });
        setState((previous) =>
          revision === eventRevision.current || previous?.id !== next.id
            ? next
            : { ...previous, dialog: next.dialog, warning: next.warning },
        );
      }),
    [ensure, runCommand, roleId, thread],
  );
  const navigate = useCallback(
    async (url: string, newTab = false) => {
      let succeeded = false;
      await runCommand(async () => {
        const lease = await ensure();
        if (!lease) return;
        if (newTab)
          setState(
            await browserCommand(roleId, thread, 'native', {
              leaseId: lease,
              command: { kind: 'new-tab' },
            }),
          );
        await browserInput(roleId, thread, lease, { kind: 'navigate', url });
        succeeded = true;
        void window.pitchcrewBrowser?.focusPage(nativeId!).catch(() => {});
      });
      return succeeded;
    },
    [ensure, runCommand, roleId, thread, nativeId],
  );
  const { closedTabs, forgetClosed } = history;
  const restoreClosed = useCallback(async () => {
    const tab = closedTabs[0];
    if (tab && (await navigate(tab.url, true))) forgetClosed(tab.url);
  }, [closedTabs, forgetClosed, navigate]);
  // Native Find needs control in the desktop host, so opening it while idle takes control.
  const openFind = useCallback(
    (open: boolean) => {
      if (!open) return setFindOpen(false);
      // Searching needs control in the desktop host: open only once it is held.
      void ensure().then(
        (lease) => setFindOpen(!!lease),
        () => setFindOpen(false),
      );
    },
    [ensure],
  );
  useNativeShortcuts(
    active && enabled ? nativeId : undefined,
    control.available,
    state,
    command,
    openFind,
    control.working,
    restoreClosed,
  );
  return {
    active,
    pending: !!window.pitchcrewBrowser && !!identity && !owner,
    identity,
    state: current,
    findOpen,
    setFindOpen: openFind,
    command,
    /** Takes control first while the agent is idle; resolves undefined when it cannot. */
    ensure,
    navigate,
    history,
  };
};
export type NativeBrowserModel = ReturnType<typeof useNativeBrowser>;
