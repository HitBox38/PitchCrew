import type { ChatViewProps } from '@/ChatView/types.ts';
import { useChatView } from '@/ChatView/hooks/useChatView.ts';
import { validateAttachments } from '@/ChatView/attachment-helpers.ts';
import { chatPanelPresence, chatWorkspacePresence } from '@/ChatView/presence.ts';
import { ConversationAnnouncer } from '@/ChatView/components/ConversationAnnouncer.tsx';
import { ChatSettingsPanels } from '@/ChatView/components/ChatSettingsPanels.tsx';
import { AgentBrowser } from '@/AgentBrowser/index.tsx';
import { QuestionDockProvider } from '@/UserQuestions/QuestionDockProvider.tsx';
import { focusAfterReveal, questionReturnFocus } from '@/UserQuestions/focus.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useThreadFrame } from '../context.ts';
import type { CSSProperties } from 'react';
import { ThreadTimeline } from './ThreadTimeline.tsx';
import { ThreadDock } from './ThreadDock.tsx';
import { CrewPanel } from './CrewPanel.tsx';
import { protectJobLink, threadBrowser } from './panels.ts';
import '@/styles/chat.css';
import './chat.css';

export const ThreadChat = (props: { thread: string; focusRunId?: string }) => {
  const data = useWorkspaceStore((state) => state.data);
  const working = useWorkspaceStore((state) => state.working);
  const { action, openCard, setRoleId } = useWorkspaceStore.getState();
  const { openChat } = useWorkspaceNavigation();
  if (!data) return null;
  return (
    <ThreadSession
      {...props}
      data={data}
      working={working}
      action={action}
      onThread={openChat}
      onOpenCard={openCard}
      onConfigure={setRoleId}
    />
  );
};

const ThreadSession = (props: ChatViewProps) => {
  const { section, card } = useThreadFrame();
  const view = useChatView({
    ...props,
    allowNextStep: !!card,
    action: section ? protectJobLink(props) : props.action,
  });
  const browserPanel = {
    ...threadBrowser(view, !!section),
    hide: () => {
      view.browserPanel.hide();
      if (card) focusAfterReveal(questionReturnFocus);
    },
  };
  const chat = { ...view, browserPanel };
  const host = chatWorkspacePresence.useRoot();
  const lane = chatPanelPresence.useRoot();
  return (
    <host.Provider value={host.register}>
      <section aria-label="Agent conversations" className="tc-session">
        <div
          {...host.attributes}
          className="tc-chat chat-workspace"
          data-chat-width={chat.width}
          data-browser-open={chat.browserPanel.open}
          style={{ '--browser-width': `${chat.browserPanel.width}px` } as CSSProperties}
        >
          <ConversationAnnouncer key={chat.thread} {...chat} />
          <QuestionDockProvider
            questions={chat.questions}
            activeQuestionId={chat.activeQuestionId}
            onWriteMessage={chat.writeMessage}
            onQuestionResolved={chat.questionResolved}
          >
            <lane.Provider value={lane.register}>
              <div {...lane.attributes} className="tc-lane chat-panel">
                <ThreadTimeline key={`${chat.thread}:${chat.focusRunId ?? ''}`} chat={chat} />
                <ThreadDock chat={chat} />
              </div>
            </lane.Provider>
          </QuestionDockProvider>
          {chat.pane === 'work' && !chat.dialog ? <CrewPanel chat={chat} /> : null}
          <ChatSettingsPanels {...chat} />
          <AgentBrowser
            {...chat}
            onAttachBrowserFile={(file) => {
              const error = validateAttachments([...chat.files, file]);
              if (error) throw new Error(error);
              chat.addFiles([file]);
            }}
          />
        </div>
      </section>
    </host.Provider>
  );
};
