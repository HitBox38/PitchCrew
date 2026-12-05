import { useBrowserApprovalVisibility } from './useBrowserApprovalVisibility.ts';
import { useBrowserControl } from './useBrowserControl.ts';
import { useBrowserFrame } from './useBrowserFrame.ts';
import { useBrowserHandback } from './useBrowserHandback.ts';
import { useBrowserLayout } from './useBrowserLayout.ts';
import { useBrowserPageSize } from './useBrowserPageSize.ts';
import { useBrowserPanelPresence } from './useBrowserPanelPresence.ts';
import { useBrowserPresentation } from './useBrowserPresentation.ts';
import { useNativeBrowser } from './useNativeBrowser.ts';
import {
  activeNativeBrowser,
  firstBrowserError,
  heldBrowserRunIds,
  isBrowserSessionOpen,
  isIdleBrowserSession,
  isLiveBrowserStream,
  isPanelBesideChat,
} from '../presentation.ts';
import type { AgentBrowserProps } from '../types.ts';

export const useAgentBrowserState = (props: AgentBrowserProps) => {
  useBrowserApprovalVisibility(props);
  const { browserPanel, thread } = props;
  const roleId = browserPanel.role?.id ?? '';
  const session = browserPanel.session;
  const control = useBrowserControl(
    roleId,
    thread,
    browserPanel.refresh,
    props.conversation?.cardId,
    // No agent run is using this browser: the user can browse without Take control first. A session
    // still marked manual without a lease here lapsed or is held elsewhere and needs Recover control.
    isIdleBrowserSession(session),
  );
  const presentation = useBrowserPresentation();
  const layout = useBrowserLayout(props, presentation);
  useBrowserPanelPresence(
    isPanelBesideChat(browserPanel.open, browserPanel.available, presentation.narrow),
    heldBrowserRunIds(browserPanel.sessions, session, control.leaseId),
  );
  const enabled = isBrowserSessionOpen(browserPanel.open, session);
  const native = useNativeBrowser(roleId, thread, session?.native, enabled, control);
  const { nudged } = useBrowserHandback(
    control,
    session,
    native.identity?.id,
    browserPanel.role?.name,
  );
  const { device, viewport } = useBrowserPageSize(props, control, native, enabled);
  const stream = useBrowserFrame(roleId, thread, isLiveBrowserStream(enabled, native, layout.view));
  const role = browserPanel.available ? browserPanel.role : undefined;
  return {
    role,
    control,
    presentation,
    layout,
    native,
    nudged,
    device,
    viewport,
    frame: stream.frame,
    error: firstBrowserError(control.error, viewport.error, stream.error, browserPanel.error),
    headingView: layout.switchable ? layout.view : undefined,
    headingNative: activeNativeBrowser(native, layout.view),
    shownPacket: layout.view === 'packet' ? layout.packet : undefined,
  };
};
