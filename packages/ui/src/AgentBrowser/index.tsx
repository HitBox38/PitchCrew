import { BrowserPanelHeading } from './components/BrowserPanelHeading.tsx';
import { BrowserApprovals } from './components/BrowserApprovals.tsx';
import { BrowserResizer } from './components/BrowserResizer.tsx';
import { BrowserSurface } from './components/BrowserSurface.tsx';
import { BrowserContent } from './components/BrowserContent.tsx';
import { BrowserPacketView } from './components/BrowserPacketView.tsx';
import { BrowserExpandedSide } from './components/BrowserExpandedSide.tsx';
import { BrowserReply } from './components/BrowserReply.tsx';
import { useAgentBrowserState } from './hooks/useAgentBrowserState.ts';
import type { AgentBrowserProps } from './types.ts';

export const AgentBrowser = (props: AgentBrowserProps) => {
  const { browserPanel } = props;
  const {
    role,
    control,
    presentation,
    layout,
    native,
    nudged,
    device,
    viewport,
    frame,
    error,
    headingView,
    headingNative,
    shownPacket,
  } = useAgentBrowserState(props);
  if (!role) return null;
  const { view, switchable, sideColumn, modal, toggleExpanded } = layout;
  const approvals = <BrowserApprovals {...props} control={control} view={view} nudged={nudged} />;
  return (
    <BrowserSurface modal={modal} open={browserPanel.open} name={role.name} hide={layout.dismiss}>
      {!modal ? <BrowserResizer browserPanel={browserPanel} /> : null}
      <BrowserPanelHeading
        {...props}
        control={control}
        narrow={presentation.narrow}
        expanded={presentation.expanded}
        view={headingView}
        toggleExpanded={toggleExpanded}
        nudged={nudged}
        native={headingNative}
      />
      {error ? (
        <p className="form-error px-4" role="alert">
          {error}
        </p>
      ) : null}
      <BrowserContent
        {...props}
        hidden={view === 'packet'}
        tabPanel={switchable}
        native={native}
        control={control}
        viewport={viewport}
        device={device}
        frame={frame}
        presentation={presentation}
      />
      {shownPacket ? <BrowserPacketView {...shownPacket} /> : null}
      {/* The narrow sheet covers the chat, so it carries the message box too. */}
      {presentation.narrow ? <BrowserReply {...props} name={role.name} /> : null}
      {sideColumn ? <BrowserExpandedSide {...props} approvals={approvals} /> : approvals}
    </BrowserSurface>
  );
};
