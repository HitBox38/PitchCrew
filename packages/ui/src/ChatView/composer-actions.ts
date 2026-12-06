import type { ChatComposerProps } from './types.ts';
import { followUpLabels, nameList, queueHoldWording, sendNote } from './composer-status.ts';
import { conversationQueueHold, type QueueHold } from './queue-recovery-plan.ts';
import { composerRetryLabel, composerRetryNote } from './composer-retry.ts';

const roleDisplayName = (props: Pick<ChatComposerProps, 'data'>, id: string) =>
  props.data.roles.find((role) => role.id === id)?.name ?? id;

const shortFollowUpLabel = (
  sendMode: ChatComposerProps['sendMode'],
  queueHold: QueueHold | undefined,
  hasQuestions: boolean,
) => {
  if (sendMode !== 'queue') return 'Interrupt';
  if (queueHold) return queueHoldWording(queueHold).short;
  return hasQuestions ? 'After answer' : 'After reply';
};

export const composerSendActionState = (props: ChatComposerProps) => {
  const hasInput = !!props.draft.trim() || !!props.files.length;
  const canStop = !!props.running.length;
  const queueHold = conversationQueueHold(props.data, props.thread);
  const status = {
    hasInput,
    busy: props.busy,
    busyElsewhere: props.busyElsewhere,
    sendMode: props.sendMode,
    running: props.running
      .filter((run) => !run.reviewSeatReservation)
      .map((run) => roleDisplayName(props, run.roleId)),
    asking: props.questions.map((question) => roleDisplayName(props, question.roleId)),
    queueHold,
  };
  const labels = followUpLabels(status);
  const activeLabel = props.sendMode === 'queue' ? labels.queue : labels.interrupt;
  const shortLabel = shortFollowUpLabel(props.sendMode, queueHold, !!props.questions.length);
  const note = composerRetryNote(props.retryMode) || (props.busy ? '' : sendNote(status));
  return {
    hasInput,
    canStop,
    showFollowUp: props.busy && hasInput && !props.retryMode,
    showSubmit: !canStop || hasInput,
    note,
    activeLabel,
    shortLabel,
    items: [
      { value: 'queue', label: labels.queue },
      { value: 'interrupt', label: labels.interrupt },
    ],
  };
};

const submitAriaLabel = (
  props: Pick<ChatComposerProps, 'retryMode' | 'busy' | 'sendMode'>,
  held: boolean,
  wording: ReturnType<typeof queueHoldWording> | false | undefined,
  interruptLabel: string,
) => {
  if (props.retryMode) return composerRetryLabel(props.retryMode);
  if (held) {
    return wording
      ? `Queue message until you answer and ${wording.conjunction}`
      : 'Queue message for after your answer';
  }
  if (wording) return `Queue message for after ${wording.after}`;
  if (props.busy && props.sendMode === 'queue') return 'Queue follow-up';
  if (props.busy) return interruptLabel;
  return 'Send message';
};

const submitTitle = (
  props: Pick<ChatComposerProps, 'retryMode' | 'busy' | 'sendMode'>,
  held: boolean,
  wording: ReturnType<typeof queueHoldWording> | false | undefined,
  asking: string,
  interruptLabel: string,
) => {
  if (props.retryMode) return composerRetryNote(props.retryMode);
  if (held) {
    const extra = wording ? ` and ${wording.conjunction}` : '';
    return `Sends after you answer ${asking}${extra} · Enter to queue`;
  }
  if (wording) return `Sends after ${wording.after} · Enter to queue`;
  if (props.busy && props.sendMode === 'interrupt') return interruptLabel;
  return 'Enter to send · Shift + Enter for a new line';
};

export const composerSubmitPresentation = (props: ChatComposerProps, hasInput: boolean) => {
  const interruptLabel = props.busyElsewhere ? 'Stop current and send' : 'Interrupt and send';
  const queuing = !props.busy || props.sendMode === 'queue';
  const held = !!props.questions.length && queuing;
  const hold = queuing && conversationQueueHold(props.data, props.thread);
  const wording = hold && queueHoldWording(hold);
  const asking = nameList(
    props.questions.map((question) => roleDisplayName(props, question.roleId)),
  );
  return {
    ariaLabel: submitAriaLabel(props, held, wording, interruptLabel),
    title: submitTitle(props, held, wording, asking, interruptLabel),
    disabled: !hasInput || props.working || props.sending || !props.available,
    text: props.retryMode ? 'Retry' : held ? 'Queue' : 'Send',
  };
};
