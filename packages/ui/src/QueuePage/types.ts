import type { AgentTask, ChatRequest, Run, WorkQueueView } from '@pitchcrew/core';
import type { StartBlock } from '@/lib/agent-start.ts';

/** Keyboard and menu equivalents of dragging one item; absent when that move is impossible. */
export type QueueMoves = {
  up?: () => void;
  down?: () => void;
  makeNext?: () => void;
  toEnd?: () => void;
};

export type QueueHeadPreview = {
  roleId: string | null;
  agent: string | null;
  label: string;
  chain: string | null;
  remaining: number;
};

export type QueueWorkingEntry = {
  queue: WorkQueueView;
  runs: Run[];
  reserved: Run | undefined;
  afterRequests: ChatRequest[];
  tasks: AgentTask[];
};

export type QueueNeedsKind = 'waiting' | 'failed' | 'interrupted' | 'limit' | 'blocked' | 'start';

export type QueueNeedsEntry = {
  queue: WorkQueueView;
  kind: QueueNeedsKind;
  tone: 'ochre' | 'rose';
  detail: string;
  answerThreadId?: string;
  failedRequest?: ChatRequest;
  failedTask?: AgentTask;
  startBlock?: StartBlock & { roleId: string };
  canShortlist?: boolean;
  briefHold?: boolean;
};

export type QueueReadyEntry = {
  queue: WorkQueueView;
  place: 'starting' | 'checking' | number;
};

export type QueueSections = {
  working: QueueWorkingEntry[];
  needsYou: QueueNeedsEntry[];
  upNext: QueueReadyEntry[];
  paused: WorkQueueView[];
  activeAgents: number;
};
