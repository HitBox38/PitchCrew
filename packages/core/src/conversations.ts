import { z } from 'zod';
import { browserModeSchema } from './computer.ts';
import { roleIdSchema } from './roles.ts';
import { runtimeIds } from './states.ts';
import { reasoningLevels } from './reasoning.ts';
import type { ChatAttachment } from './chat-attachments.ts';
import type { RuntimeConfiguration } from './runtime.ts';

export interface Conversation {
  id: string;
  title: string;
  kind: 'direct' | 'group' | 'agent_dm' | 'history' | 'routine' | 'application';
  participants: string[];
  leadId: string | null;
  cardId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  deletedAt?: string;
  pinned: boolean;
  notifyAll?: boolean;
  configurations: Record<string, Partial<RuntimeConfiguration>>;
  parentId?: string;
  /** A suggested handoff belongs to a specific completed reply. */
  nextStep?: NonNullable<import('./chat.ts').ChatResult['nextStep']> & {
    messageId: string;
    roleId: string;
    requestId?: string;
  };
  /** The accepted proposal is also the durable receipt for retried clicks. */
  handoff?: { threadId: string; messageId: string };
  routineId?: string;
  summary?: { content: string; through: string; sources: string[] };
}
export interface ChatRequest {
  /** The sending client can display and accept a next-step suggestion for this turn. */
  allowNextStep?: true;
  /** The user accepted a next step. Its message is the proposing agent's handoff, not user text. */
  fromHandoff?: true;
  /** Durable receipt for one user send; retries must carry the same normalized payload. */
  submission?: { id: string; digest: string };
  submissionApprovalId?: string;
  boardAction?: import('./work-queue.ts').BoardAction;
  deepReviewOptions?: import('./deep-reviews.ts').DeepReviewOptions;
  routine?: { routineId: string; scheduledFor: string; manual?: true };
  /**
   * Queued by an external MCP app, never by the user's own sends. Its runs and
   * everything that follows from them (crew follow-ups, answer continuations) browse in Supervised.
   */
  external?: true;
  deepReviewPreferences?: {
    secondOpinions: boolean;
    requestedPerspectives: import('./deep-review-labels.ts').ReviewPerspective[];
  };
  deepReviewRequest?: {
    cardId: string;
    resumeId?: string;
    preferences?: ChatRequest['deepReviewPreferences'];
  };
  id: string;
  threadId: string;
  messageId: string;
  content: string;
  attachments: ChatAttachment[];
  references?: import('./chat-references.ts').ChatReference[];
  createdAt: string;
  order: number;
  deliveries: {
    roleId: string;
    status: 'queued' | 'paused' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
    runId: string | null;
    error: string;
  }[];
  summarize?: boolean;
  userInputId?: string;
  rootRunId?: string;
  /** User-initiated delegation round anchored by this request. */
  roundId?: string;
  mode?: 'chat' | 'workflow';
  /**
   * Set by the workspace snapshot on a settled request whose `content`, `attachments` and
   * `references` were blanked; the saved message keeps the text. Never stored in events.
   */
  compact?: true;
}
/** Receipt lookups expose acceptance identity rather than saved request content or digests. */
export interface ChatSubmissionReceipt {
  id: string;
  threadId: string;
  submission: { id: string };
}
export interface AgentMemory {
  id: string;
  roleId: string;
  content: string;
  tags: string[];
  source: { threadId: string; messageId?: string; runId?: string };
  updatedAt: string;
  deleted: boolean;
}
export const conversationInput = z.object({
  title: z.string().trim().min(1).max(120),
  participants: z
    .array(roleIdSchema)
    .min(1)
    .transform((ids) => [...new Set(ids)]),
  leadId: roleIdSchema.optional(),
  cardId: z.uuid().nullable().default(null),
});
export const conversationPatch = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  participants: z
    .array(roleIdSchema)
    .min(1)
    .transform((ids) => [...new Set(ids)])
    .optional(),
  leadId: roleIdSchema.nullable().optional(),
  cardId: z.uuid().nullable().optional(),
  archived: z.boolean().optional(),
  pinned: z.boolean().optional(),
  notifyAll: z.boolean().optional(),
  configurations: z
    .record(
      roleIdSchema,
      z.object({
        browserMode: browserModeSchema.optional(),
        runtime: z.enum(runtimeIds).optional(),
        model: z.string().max(200).optional(),
        reasoning: z.enum(reasoningLevels).nullable().optional(),
      }),
    )
    .optional(),
});
export const memoryInput = z.object({
  content: z.string().trim().min(1).max(8000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export interface ConversationSession {
  id: string;
  nativeId: string | null;
  directoryId: string;
  threadId: string;
  roleId: string;
  runtime: RuntimeConfiguration['runtime'];
  revision: string;
  lastMessageId: string | null;
  invalid: boolean;
}
