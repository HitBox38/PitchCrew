import type { useChatView } from '@/ChatView/hooks/useChatView.ts';
import type { Action } from '@/WorkspaceStore/index.ts';
import type { RoleId, Snapshot } from '@pitchcrew/core';
import type { ComposerRetryMode } from './composer-retry.ts';

export type ChatThread = RoleId | 'crew';

export interface ChatViewProps {
  allowNextStep?: boolean;
  data: Snapshot;
  thread: ChatThread;
  focusRunId?: string;
  onThread: (thread: ChatThread) => void;
  onConfigure: (id: RoleId) => void;
  onOpenCard: (id: string) => void;
  action: Action;
  working: boolean;
}
export type ChatViewModel = NonNullable<ReturnType<typeof useChatView>>;

export type ChatComposerProps = Pick<
  ChatViewModel,
  | 'data'
  | 'draftReferences'
  | 'setDraftReferences'
  | 'messages'
  | 'role'
  | 'available'
  | 'error'
  | 'send'
  | 'sendDelegation'
  | 'files'
  | 'addFiles'
  | 'removeFile'
  | 'inputRef'
  | 'busy'
  | 'busyElsewhere'
  | 'draft'
  | 'changeDraft'
  | 'offerDraft'
  | 'sending'
  | 'thread'
  | 'working'
  | 'recipient'
  | 'recipientItems'
  | 'setRecipient'
  | 'cardId'
  | 'jobItems'
  | 'patchConversation'
  | 'attached'
  | 'onOpenCard'
  | 'readOnly'
  | 'conversation'
  | 'browserPanel'
  | 'participants'
  | 'sendMode'
  | 'setSendMode'
  | 'running'
  | 'action'
  | 'setDialog'
  | 'questions'
> &
  ComposerRetryMode;

export type ComposerHintProps = Pick<ChatViewModel, 'role'>;

export type ConversationHeadingProps = Pick<
  ChatViewModel,
  | 'browserPanel'
  | 'questions'
  | 'attention'
  | 'thread'
  | 'roleId'
  | 'role'
  | 'roleState'
  | 'running'
  | 'data'
  | 'onConfigure'
  | 'conversation'
  | 'participants'
  | 'setDialog'
  | 'patchConversation'
  | 'action'
  | 'working'
  | 'messages'
  | 'readOnly'
  | 'recipient'
  | 'recipientItems'
  | 'setRecipient'
  | 'attached'
  | 'onOpenCard'
  | 'dialog'
  | 'width'
  | 'setWidth'
  | 'insertMention'
>;

export type ConversationPanelProps = Pick<
  ChatViewModel,
  | 'focusRunId'
  | 'answerQuestion'
  | 'thread'
  | 'role'
  | 'name'
  | 'messages'
  | 'roleId'
  | 'applyStarter'
  | 'attached'
  | 'data'
  | 'streamingIds'
  | 'reduced'
  | 'onOpenCard'
  | 'readOnly'
  | 'conversation'
  | 'participants'
  | 'sendMode'
  | 'setSendMode'
  | 'insertMention'
  | 'replyToMessage'
  | 'action'
  | 'working'
>;

export type ConversationWelcomeProps = Pick<
  ChatViewModel,
  | 'thread'
  | 'roleId'
  | 'role'
  | 'applyStarter'
  | 'attached'
  | 'conversation'
  | 'readOnly'
  | 'participants'
  | 'name'
  | 'insertMention'
>;

export type CrewWorkPanelProps = Pick<
  ChatViewModel,
  | 'data'
  | 'thread'
  | 'role'
  | 'proposals'
  | 'skillProposals'
  | 'tasks'
  | 'rounds'
  | 'action'
  | 'working'
  | 'onConfigure'
  | 'roleId'
  | 'onOpenCard'
  | 'readOnly'
  | 'conversation'
  | 'participants'
  | 'sendMode'
  | 'setSendMode'
>;

export type MessageTranscriptProps = Pick<
  ChatViewModel,
  | 'focusRunId'
  | 'messages'
  | 'data'
  | 'streamingIds'
  | 'reduced'
  | 'name'
  | 'thread'
  | 'onOpenCard'
  | 'answerQuestion'
> &
  Partial<
    Pick<
      ChatViewModel,
      'replyToMessage' | 'participants' | 'conversation' | 'readOnly' | 'action' | 'working'
    >
  >;

export type ConversationEditorProps = Pick<
  ChatViewModel,
  | 'data'
  | 'conversation'
  | 'roleId'
  | 'dialog'
  | 'setDialog'
  | 'action'
  | 'onThread'
  | 'working'
  | 'jobItems'
>;
