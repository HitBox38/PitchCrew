import type { ChatMessage, ChatRequest, Run, Snapshot, TranscriptItem } from '@pitchcrew/core';
import type { MessageTranscriptProps } from './types.ts';
import type { PlacedJobEvents } from './job-events.ts';

export type TranscriptEntryProps = Omit<MessageTranscriptProps, 'messages' | 'focusRunId'> & {
  item: TranscriptItem;
  /** Added since the page opened: it enters, and as a user message the scroller pins it. */
  fresh: boolean;
  /** Mounted after the page opened, so its first frame lays out at real height before skipping. */
  measure?: boolean;
  /** Starts a new day, so it shows the day. */
  day: boolean;
  events?: PlacedJobEvents;
  continued: boolean;
  replying: boolean;
};

const shallow = (a: object, b: object) => {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(right);
  return keys.length === Object.keys(left).length && keys.every((key) => left[key] === right[key]);
};
/** What an entry reads from the snapshot. A question or answer reads more, so it always renders. */
export const transcriptEntryReads = [
  'cards',
  'roles',
  'skills',
  'profile',
  'approvals',
  'memories',
] as const;
/** Snapshot slices read through derived helpers (`requestOf`, `jobOf`, `runOf`) rather than direct reference. */
export const transcriptEntryDerivedReads = ['chatRequests', 'conversations', 'runs'] as const;
/** Of the conversations (which change with every message's preview), only the attached job. */
const jobOf = (props: TranscriptEntryProps) =>
  props.data.conversations?.find((item) => item.id === props.thread)?.cardId;
const sameList = (a?: readonly string[], b?: readonly string[]) =>
  a === b || (a?.length === b?.length && !!a && !!b && a.every((item, index) => item === b[index]));
const runIndexes = new WeakMap<readonly Run[], Map<string, Run>>();
const byRunId = (runs: readonly Run[]) => {
  let index = runIndexes.get(runs);
  if (!index) {
    index = new Map();
    for (const run of runs) index.set(run.id, run);
    runIndexes.set(runs, index);
  }
  return index;
};
export const runOf = (data: Snapshot, message: ChatMessage): Run | undefined =>
  message.runId && message.from !== 'user' && message.from !== 'system' && data.runs
    ? byRunId(data.runs).get(message.runId)
    : undefined;
/** One index per request array. The store keeps an unchanged array's identity across updates. */
const indexes = new WeakMap<readonly ChatRequest[], Map<string, ChatRequest>>();
const byMessage = (requests: readonly ChatRequest[]) => {
  let index = indexes.get(requests);
  if (!index) {
    index = new Map();
    // The first request for a message wins, as `find` did.
    for (const request of requests)
      if (!index.has(request.messageId)) index.set(request.messageId, request);
    indexes.set(requests, index);
  }
  return index;
};
export const requestOf = (data: Snapshot, message: ChatMessage): ChatRequest | undefined =>
  message.from === 'user' && data.chatRequests
    ? byMessage(data.chatRequests).get(message.id)
    : undefined;
/** A user message whose every delivery was cancelled before it reached an agent. */
export const cancelledUnsent = (data: Snapshot, message: ChatMessage) => {
  const deliveries = requestOf(data, message)?.deliveries ?? [];
  return (
    !!deliveries.length &&
    deliveries.every((delivery) => !delivery.runId && delivery.status === 'cancelled')
  );
};

/**
 * Whether an entry would render the same. The store shares unchanged data across updates, so
 * comparing references is enough; `name` only reads the roles, which are compared, and the
 * handlers are stable.
 */
export const sameEntry = (a: TranscriptEntryProps, b: TranscriptEntryProps) => {
  const [x, y] = [a.item, b.item];
  if (x.kind !== y.kind || x.id !== y.id || x.createdAt !== y.createdAt) return false;
  if (x.kind === 'turn' && y.kind === 'turn' && !shallow(x.run, y.run)) return false;
  if (x.kind === 'message' && y.kind === 'message') {
    if (x.message !== y.message || y.message.userInput) return false;
    if (a.streamingIds.has(x.id) !== b.streamingIds.has(y.id)) return false;
    if (requestOf(a.data, x.message) !== requestOf(b.data, y.message)) return false;
    if (runOf(a.data, x.message) !== runOf(b.data, y.message)) return false;
  }
  return (
    a.fresh === b.fresh &&
    a.measure === b.measure &&
    a.day === b.day &&
    a.events === b.events &&
    a.continued === b.continued &&
    a.replying === b.replying &&
    a.reduced === b.reduced &&
    a.thread === b.thread &&
    a.readOnly === b.readOnly &&
    a.onOpenCard === b.onOpenCard &&
    a.answerQuestion === b.answerQuestion &&
    a.replyToMessage === b.replyToMessage &&
    a.conversation?.leadId === b.conversation?.leadId &&
    sameList(a.participants, b.participants) &&
    jobOf(a) === jobOf(b) &&
    transcriptEntryReads.every((key) => a.data[key] === b.data[key])
  );
};

export const transcriptMessagePresentation = ({
  message,
  data,
  streamingIds,
  reduced,
  thread,
  continued,
  entering,
  pendingFlight,
}: {
  message: ChatMessage;
  data: Snapshot;
  streamingIds: Set<string>;
  reduced: boolean;
  thread: string;
  continued?: boolean;
  entering?: boolean;
  pendingFlight: boolean;
}) => {
  const job = data.cards.find((card) => card.id === message.cardId);
  const sameJob = data.conversations?.some((item) => item.id === thread && item.cardId === job?.id);
  const streaming = streamingIds.has(message.id);
  const fromAgent = message.from !== 'user' && message.from !== 'system';
  return {
    job,
    sameJob: sameJob ? '' : undefined,
    streaming,
    initial: entering && !pendingFlight ? { opacity: 0, y: reduced ? 0 : 8 } : (false as const),
    from: message.from === 'user' ? ('user' as const) : ('assistant' as const),
    isSystem: message.from === 'system',
    dataContinued: continued ? '' : undefined,
    fromAgent,
    unsent: cancelledUnsent(data, message),
    showReplyActions: fromAgent && !message.userInput && !streaming,
  };
};
