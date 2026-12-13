import { deliveryLifecycle } from '@pitchcrew/core/lifecycles';
import type { Snapshot, UserInputRequest } from '@pitchcrew/core';

type AnswerKey = { key: string; shiftKey: boolean; altKey: boolean; isComposing: boolean };

/** An explicit collapse persists; removed or newly arrived questions select the first pending one. */
export const activeQuestion = (
  questions: readonly { id: string }[],
  selected: string | undefined,
) =>
  selected === ''
    ? ''
    : questions.some((question) => question.id === selected)
      ? selected
      : questions[0]?.id;

/** Enter answers, as in the message box; Shift+Enter adds a line and IME composition is left alone. */
export const submitsAnswer = ({ key, shiftKey, altKey, isComposing }: AnswerKey) =>
  key === 'Enter' && !shiftKey && !altKey && !isComposing;

type ShortcutKey = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>;

/** 1–9 pick the matching option, as in T3 Code; other keys and modified presses return null. */
export const optionShortcut = (event: ShortcutKey, count: number): number | null => {
  if (event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key)) return null;
  const index = Number(event.key) - 1;
  return index < count ? index : null;
};

/** Number keys type into fields and drive menus and dialogs, so shortcuts skip those targets. */
export const ownsNumberKeys = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  !!target.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="spinbutton"], [role="combobox"], [role="dialog"], [role="menu"], [role="listbox"]',
  );

type AnswerFieldMetaForm = {
  answerOnSubmit: boolean;
  selected: readonly string[];
  error?: string | null;
  notice?: string | null;
};

/** Presentation state for a question's answer fields (label, placeholder, ARIA, preview). */
export const answerFieldMeta = (question: UserInputRequest, form: AnswerFieldMetaForm) => {
  const hasOptions = question.options.length > 0;
  const detail =
    hasOptions && (question.multiSelect || (form.answerOnSubmit && form.selected.length > 0));
  const proposedContent = question.profileEditConfirmation?.edit.content;
  const describedBy = [
    `question-title-${question.id}`,
    question.reason && `question-reason-${question.id}`,
    form.error && `answer-error-${question.id}`,
    form.notice && `answer-status-${question.id}`,
  ]
    .filter(Boolean)
    .join(' ');
  const label = detail
    ? 'Add detail (optional)'
    : hasOptions
      ? form.answerOnSubmit
        ? 'Choose an option or write your own answer'
        : 'Or write your own answer'
      : 'Your answer';
  const placeholder =
    form.answerOnSubmit && hasOptions ? undefined : hasOptions ? 'Add detail…' : 'Write an answer…';
  return {
    proposedNote: proposedContent ?? null,
    showMultiSelectHint: question.multiSelect && hasOptions,
    label,
    placeholder,
    describedBy,
  };
};

/** Submits the enclosing question form when Enter is pressed without modifiers or IME composition. */
export const submitAnswerOnKeyDown = (
  event: {
    key: string;
    shiftKey: boolean;
    altKey: boolean;
    nativeEvent: { isComposing: boolean };
    preventDefault: () => void;
    currentTarget: { form: HTMLFormElement | null };
  },
  canSubmit: boolean,
) => {
  if (!submitsAnswer({ ...event, isComposing: event.nativeEvent.isComposing })) return;
  event.preventDefault();
  if (canSubmit) event.currentTarget.form?.requestSubmit();
};

export const questionStatusLabels = {
  pending: 'Waiting for you',
  answered: 'Answered',
  cancelled: 'Cancelled',
} as const;

export const questionRoleName = (data: Snapshot, roleId: string) =>
  data.roles.find((role) => role.id === roleId)?.name ?? roleId;

export const questionContinuationState = (question: UserInputRequest, data: Snapshot) => {
  const continuation = data.chatRequests?.find(
    (request) => request.id === question.continuationRequestId,
  );
  const delivery = continuation?.deliveries[0];
  if (!continuation || !delivery || !deliveryLifecycle.is('stopped', delivery.status)) {
    return { stoppedStatus: null, otherThreadId: null };
  }
  return {
    stoppedStatus: delivery.status,
    otherThreadId: continuation.threadId !== question.threadId ? continuation.threadId : null,
  };
};
