import type { ChatViewModel } from '@/ChatView/types.ts';
import type { useBrowserControl } from './hooks/useBrowserControl.ts';
import type { BrowserFrame } from '@pitchcrew/core';
import type { ComposerRetryMode } from '@/ChatView/composer-retry.ts';
export type AgentBrowserProps = Pick<
  ChatViewModel,
  | 'browserPanel'
  | 'data'
  | 'thread'
  | 'conversation'
  | 'action'
  | 'working'
  | 'onOpenCard'
  | 'onThread'
> &
  BrowserReplyProps & { onAttachBrowserFile?: (file: File) => void };
/** The conversation's shared draft and send path, for the clay expanded view's message box. */
export type BrowserReplyProps = Pick<
  ChatViewModel,
  | 'thread'
  | 'data'
  | 'working'
  | 'draft'
  | 'changeDraft'
  | 'sending'
  | 'action'
  | 'draftReferences'
  | 'setDraftReferences'
  | 'send'
  | 'busy'
  | 'busyElsewhere'
  | 'running'
  | 'sendMode'
  | 'available'
  | 'readOnly'
  | 'files'
  | 'participants'
  | 'questions'
  | 'error'
> &
  ComposerRetryMode;
export type BrowserControl = ReturnType<typeof useBrowserControl>;
export type BrowserViewProps = {
  size: { width: number; height: number };
  frame: BrowserFrame;
  manual: boolean;
  control: BrowserControl;
  name: string;
  zoom: number;
  panView: boolean;
  takeFocus?: () => boolean;
  rememberFocus?: (focused: boolean) => void;
};
