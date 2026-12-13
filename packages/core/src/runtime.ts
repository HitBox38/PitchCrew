import type { DeepReviewRunContext, RuntimeDeadline } from './deep-reviews.ts';
import type { Conversation } from './conversations.ts';
import type { Card } from './cards.ts';
import type { ChatMessage, ChatResult } from './chat.ts';
import type { ChatAttachment } from './chat-attachments.ts';
import type { PacketRules } from './packet-rules.ts';
import type { Role } from './roles.ts';
import type { ModelReasoning } from './reasoning.ts';
import type { RunResult, RuntimeActivity, RuntimeToolFailure } from './runs.ts';
import type { ActivityToolKind } from './tool-activity.ts';
import type { Skill } from './skills.ts';
import { type RoleId, type RuntimeId } from './states.ts';
import type { ProfileFile } from './workspace.ts';

export interface RuntimeHealth {
  id: RuntimeId;
  available: boolean;
  version: string;
  detail: string;
  /** The version check was killed by its own timeout, not found missing. */
  timedOut?: boolean;
  /** A safe, actionable settings error that blocks isolated work while chat remains available. */
  applicationSettingsProblem?: string;
}
export interface RuntimeModel {
  value: string;
  label: string;
  reasoning?: ModelReasoning;
}
export interface RuntimeModelCatalog {
  models: readonly RuntimeModel[];
  modelSource: 'runtime' | 'fallback' | 'none';
  modelDetail: string;
}
export interface RuntimeInfo extends RuntimeHealth, RuntimeModelCatalog {
  /**
   * Last-known health shown while this daemon's first check of the runtime runs. Nothing
   * launches on it; composing and queueing treat the runtime as installed until the check answers.
   */
  checking?: boolean;
  usageLimit?: import('./run-limits.ts').RuntimeUsageLimit;
  /** Adapter traits copied by the daemon for the UI. Absent means false. */
  applicationIsolation?: boolean;
  /** How to enable isolation for this installation. */
  applicationIsolationProblem?: string;
  customReasoning?: boolean;
  /** Configuration can block execution independently of a compatible installation. */
  configurationError?: {
    code: 'credentials_unreadable';
    message: string;
    installationAvailable: boolean;
  };
}
export type RuntimeConfiguration = Pick<Role, 'runtime' | 'model' | 'reasoning' | 'browserMode'>;
export interface RuntimeRecommendation extends RuntimeConfiguration {
  available: boolean;
  modelSource: RuntimeModelCatalog['modelSource'];
  detail: string;
}
export interface RunContext {
  writingGuide?: {
    revision: number;
    preferences: import('./application-quality.ts').WritingPreference[];
  };
  purpose?:
    | 'source-extraction'
    | 'application-draft'
    | 'application-review'
    | 'fit'
    | 'packet-evaluation'
    | 'deep-review';
  sourceText?: string;
  deepReview?: DeepReviewRunContext;
  deadline?: RuntimeDeadline;
  userAnswers?: { questionId: string; messageId: string; answer: string; question?: string }[];
  /** The user's own chat directions for this job's packet, oldest first; they outrank Profile completeness. */
  userDecisions?: {
    messageId: string;
    decision: string;
    summary: string;
    scope: 'resume' | 'coverLetter' | 'all';
    createdAt: string;
  }[];
  card: Card;
  role: Role;
  skills?: Skill[];
  /** Explicit user-selected skills, validated by the daemon for this role and turn. */
  selectedSkills?: Skill[];
  profile: ProfileFile[];
  directory: string;
  mcp: { command: string; args: string[]; env: Record<string, string> };
  signal: AbortSignal;
  onMessage: (message: string) => void;
  /** Transient notice that the runtime stream is approaching its output limit. */
  onOutputNearLimit?: () => void;
  /** Transient live phase for transcript turns (startup, MCP connect, model turn); never saved. */
  onPhase?: (phase: string) => void;
  onActivity?: (activity: RuntimeActivity) => void;
  /**
   * Diagnostics only, for runs without an activity callback: a runtime tool call that
   * failed, in closed words. Never shown or saved.
   */
  onToolFailure?: (failure: RuntimeToolFailure & { kind: ActivityToolKind }) => void;
  request?: string;
  /** House rules checked mechanically on drafts, reviews and exports. */
  packetRules?: PacketRules;
}
export interface RuntimeAdapter {
  /** Audited launch disables native tools and ambient sessions for restricted application runs. */
  applicationIsolation?: true;
  /** Some CLI versions can still run chat but lack the restricted launch contract. */
  applicationIsolationProblem?(version: string): string | undefined;
  /** Audited independent restricted CLI children; no native shell/subagent tools. */
  reviewSubagents?: { maxConcurrent: number };
  /** Launch forwards `role.reasoning` as an explicit argument, so custom models may declare levels. */
  customReasoning?: true;
  id: RuntimeId;
  sessionSupport?: 'resume';
  models: readonly RuntimeModel[];
  listModels?(signal?: AbortSignal): Promise<readonly RuntimeModel[]>;
  detect(): Promise<RuntimeHealth>;
  run(context: RunContext): Promise<RunResult>;
  chat(context: ChatContext): Promise<ChatResult>;
}
export interface ChatContext extends Omit<RunContext, 'card'> {
  card: Card | null;
  nextStepAgents?: Pick<Role, 'id' | 'name'>[];
  /** The current task is the accepted title of an agent's handoff. */
  fromHandoff?: true;
  conversation?: Pick<Conversation, 'id' | 'kind' | 'leadId' | 'participants'>;
  /** Delegation round membership: a delegate's subtask turn or the lead's collection turn. */
  delegation?: {
    part: 'delegate' | 'collection';
    leadId: RoleId;
    initiator: 'user' | RoleId;
    delegates: RoleId[];
  };
  session?: { id?: string; directory: string };
  onSession?: (id: string) => void;
  messages: ChatMessage[];
  fileCitations?: import('./chat-citations.ts').ChatFileCitation[];
  attachments?: (ChatAttachment & { messageId: string; path: string })[];
  /** Current reply text, replacing the previous preview. Empty text clears it. */
  onReply?: (text: string) => void;
  /** Public commentary and action lifecycle; never private chain of thought. */
  onActivity?: (activity: RuntimeActivity) => void;
}
