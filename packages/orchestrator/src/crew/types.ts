import { Board } from '@pitchcrew/board';
import type { InstructionUpdatePreferences } from '../instruction-updates.ts';
import type { OnboardingPreferences } from '../onboarding.ts';
import type { PacketRulesStore } from '../packet-rules.ts';
import type { SkillPreview } from '@pitchcrew/core';
import {
  type AgentTask,
  type Card,
  type CardState,
  type ChatMessage,
  type ChatRequest,
  type ChatStreamState,
  type ChatStreamUpdate,
  type ProfileFile,
  type Role,
  type RoleId,
  type RoleProposal,
  type Run,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModelCatalog,
  type Skill,
  type SkillProposal,
  type Snapshot,
} from '@pitchcrew/core';
import { type BaseSkill } from '@pitchcrew/core/base-skills';
import { ComputerManager } from '@pitchcrew/mcp/computer';
import { ConnectorManager } from '@pitchcrew/mcp/connectors';
import type { ProfileOrganizationStore } from '../profile-organization.ts';
import type { ProfileSourceManager } from '../profile-sources/index.ts';
import type { JobSourceManager } from '../job-sources/index.ts';
import type { DetectorManager } from '../detectors/index.ts';

/** Shared run state. Internal to the orchestrator; never exposed to runtime adapters. */
export type SnapshotOptions = { workspace?: boolean; deferWorkspaceDetails?: boolean };

export interface DraftSkillEvidence {
  skills: readonly Skill[];
  selectedSkills?: readonly Skill[];
  readSkillIds: ReadonlySet<string>;
  /** Merge with the current packet's skill record instead of replacing it (automatic layout repair). */
  preservePrevious?: boolean;
}
export interface ResultEvidence {
  contextRevision: string;
  runId: string;
  draft?: DraftSkillEvidence;
}

export interface CrewContext {
  diagnostics?: import('@pitchcrew/core').DiagnosticSink;
  funnelUsage?: import('@pitchcrew/core').DiagnosticSink;
  readonly directory: string;
  readonly dev: boolean;
  readonly daemonUrl: string;
  readonly mcpEntry: string;
  board: Board;
  queueChains: Map<string, string>;
  queueReservations: Map<string, { lane: string; root: string; thread: string; role: string }>;
  deepReviewExecutions: Map<string, import('./deep-reviews/types.ts').LiveDeepReview>;
  onboarding: OnboardingPreferences;
  instructionUpdatePreferences: InstructionUpdatePreferences;
  skillUpdateChecks: import('../skill-update-checks/index.ts').SkillUpdateChecks;
  packetRules: PacketRulesStore;
  connectors: ConnectorManager;
  profileSources: ProfileSourceManager;
  profileOrganization: ProfileOrganizationStore;
  jobSources: JobSourceManager;
  detectors: DetectorManager;
  profileWriting: boolean;
  profileRevision: number;
  computer: ComputerManager;
  capabilities: Map<string, RunCapability>;
  controllers: Map<string, AbortController>;
  streamingMessages: Map<string, ChatMessage>;
  runActivities: Map<
    string,
    {
      entries: import('@pitchcrew/core').RunActivity[];
      truncated: boolean;
      phase?: string;
      postingCheckProgress?: string;
    }
  >;
  chatListeners: Set<(messagesChanged: boolean) => void>;
  draining: boolean;
  scheduling: boolean;
  schedulerTimer?: ReturnType<typeof setInterval>;
  drainAgain: boolean;
  closing: boolean;
  initializing: boolean;
  configuring: Set<RoleId>;
  deciding: Set<string>;
  runtimes: RuntimeInfo[];
  /** Runtimes show saved health until the first check after startup; no work starts meanwhile. */
  runtimesPending?: boolean;
  /** The first runtime check after startup; settles, never rejects. */
  runtimeCheck?: Promise<void>;
  runtimeMaintenance: import('../runtime-maintenance/index.ts').RuntimeMaintenance;
  runtimeSetup: import('../runtime-setup/index.ts').RuntimeSetupManager;
  runtimeAuth: import('../runtime-setup/auth.ts').RuntimeAuthManager;
  runtimeConnections: import('../runtime-connections/index.ts').RuntimeConnections;
  modelCatalogs: Map<RuntimeId, { catalog: RuntimeModelCatalog; expiresAt: number }>;
  modelRequests: Map<RuntimeId, Promise<RuntimeModelCatalog>>;
  modelController: AbortController;
  starterSkillErrors: Snapshot['starterSkillErrors'];
  starterRequest?: Promise<Snapshot['starterSkillErrors']>;
  chatState(): ChatStreamState;
  chatUpdate(includeMessages: boolean): ChatStreamUpdate;
  subscribeChat(listener: (messagesChanged: boolean) => void): () => void;
  publishChat(messagesChanged?: boolean): void;
  initialize(seedSkills?: boolean, deferRuntimeCheck?: boolean): Promise<void>;
  detect(): Promise<RuntimeInfo[]>;
  runtimeModels(id: RuntimeId, refresh?: boolean): Promise<RuntimeModelCatalog>;
  snapshot(options?: SnapshotOptions): Promise<Snapshot>;
  skills(roleId?: RoleId): Skill[];
  hasStarterSkill(starter: BaseSkill): boolean;
  seedStarterSkills(bundledOnly?: boolean): Promise<Snapshot['starterSkillErrors']>;
  previewSkill(url: string): Promise<SkillPreview>;
  saveSkill(data: unknown, id?: string, actor?: 'user' | 'system'): Skill;
  deleteSkill(id: string): { ok: boolean };
  writeRunInstructions(
    dir: string,
    role: Role,
    skills: Skill[],
    selectedSkills?: Skill[],
  ): Promise<void>;
  writeRole(role: Role): Promise<void>;
  createRole(data: unknown): Promise<Role>;
  retireRole(id: RoleId): Promise<Role>;
  restoreRole(id: RoleId): Promise<Role>;
  configureRole(
    id: RoleId,
    data: unknown,
    message?: string,
    defaultInstructionBase?: Role['defaultInstructionBase'],
  ): Promise<Role>;
  createCard(data: unknown): Card;
  moveCard(id: string, state: CardState): Card;
  saveProfile(name: string, content: string, baseline?: string | null): Promise<ProfileFile[]>;
  loadExamples(): Promise<void>;
  startRun(
    cardId: string,
    roleId: RoleId,
    task?: AgentTask,
    delivery?: { requestId: string; rootRunId: string; content: string },
    applicationDraft?: boolean,
    packetEvaluation?: boolean,
  ): Promise<Run>;
  applyResult(
    cardId: string,
    role: Role,
    data: unknown,
    profile?: ProfileFile[],
    signal?: AbortSignal,
    evidence?: ResultEvidence,
  ): Promise<void>;
  cancelRun(id: string): void;
  addMessage(
    threadId: ChatMessage['threadId'],
    from: ChatMessage['from'],
    to: ChatMessage['to'],
    content: string,
    cardId: string | null,
    runId: string | null,
    id?: string,
    notification?: ChatMessage['notification'],
    attachments?: ChatMessage['attachments'],
    references?: ChatMessage['references'],
    publish?: boolean,
  ): ChatMessage;
  sendChat(roleId: RoleId, data: unknown): Promise<Run>;
  startChatRun(
    roleId: RoleId,
    content: string,
    cardId: string | null,
    threadId: ChatMessage['threadId'],
    task?: AgentTask,
    routine?: ChatRequest['routine'],
    reasoning?: Role['reasoning'],
    attachments?: ChatMessage['attachments'],
    delivery?: { requestId: string; rootRunId: string },
  ): Promise<Run>;
  decideProposal(id: string, approved: boolean): Promise<RoleProposal>;
  decideSkillProposal(id: string, approved: boolean): SkillProposal;
  enqueue(
    capability: { runId: string; cardId: string | null; roleId: RoleId },
    roleId: RoleId,
    mode: AgentTask['mode'],
    content: string,
    trigger: AgentTask['trigger'],
    conversationId?: string,
  ): AgentTask;
  finishTask(run: Run): void;
  taskPermissionsAllow(task: AgentTask): boolean;
  drainConversationQueue(): Promise<void>;
  drainTasks(): Promise<void>;
  exportPacket(id: string, assertActive?: () => void, onWritten?: () => void): Promise<string>;
  agentCall(
    token: string,
    action: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

export interface RunCapability {
  runId: string;
  roleId: RoleId;
  cardId: string | null;
}
