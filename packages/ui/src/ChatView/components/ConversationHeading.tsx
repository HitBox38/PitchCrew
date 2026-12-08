import { ConversationIdentity } from './ConversationIdentity.tsx';
import { BrowserButton } from '@/AgentBrowser/components/BrowserButton.tsx';
import type { ConversationHeadingProps } from '@/ChatView/types.ts';
import { Button } from '@pitchcrew/design-system/button';
import { ConversationActions } from './ConversationActions.tsx';
import { ConversationViewSwitch } from './ConversationViewSwitch.tsx';
import { Square } from 'lucide-react';
import { JobStagePopover } from '@/ClayInterface/components/JobStagePopover.tsx';
import { ClayJobLinks } from './ClayJobLinks.tsx';
import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { WorkspaceMobileTitle } from '@/App/components/WorkspaceHeaderSlots.tsx';

export const ConversationHeading = (props: ConversationHeadingProps) => {
  const { role, running, participants, thread, working, action, onOpenCard } = props;
  const { isMobile } = useSidebar();
  const mobileTitle = props.attached
    ? `${props.attached.company} · ${props.attached.title}`
    : (props.conversation?.title ?? role.name);
  return (
    <>
      <WorkspaceMobileTitle>
        <ConversationActions {...props} title={mobileTitle} />
      </WorkspaceMobileTitle>
      <header className="chat-heading">
        <div className="chat-heading-lead">
          {isMobile && props.attached ? (
            <h1 className="sr-only">{mobileTitle}</h1>
          ) : (
            <ConversationIdentity {...props} />
          )}
          <JobStagePopover thread={thread} onOpenCard={onOpenCard} />
        </div>
        {isMobile ? (
          <div className="chat-mobile-view">
            <ConversationViewSwitch attention={props.attention} />
          </div>
        ) : (
          <ConversationViewSwitch attention={props.attention} />
        )}
        <div className="chat-heading-actions">
          <ClayJobLinks {...props} />
          <BrowserButton browserPanel={props.browserPanel} />
          {props.readOnly && running.length ? (
            <Button
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() => void action(`/conversations/${thread}/stop`).catch(() => {})}
            >
              <Square size={12} /> Stop {participants.length > 1 ? 'group' : ''}
            </Button>
          ) : null}
          {isMobile ? null : <ConversationActions {...props} />}
        </div>
      </header>
    </>
  );
};
