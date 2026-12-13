import { acceptStep } from './crew/next-step.ts';
import type { BoardOpenOptions } from '@pitchcrew/board';
import { startSubmission, completeSubmission } from './crew/submission-handoff.ts';
import { queueBoardAction } from './crew/queue/requests.ts';
import { workspaceQueue } from './crew/queue/projection.ts';
import { configureQueue, updateQueue, moveQueueRequest } from './crew/queue/commands.ts';
import { startDeepReview } from './crew/deep-reviews/index.ts';
import { qualityUserAction } from './quality/user.ts';
import { snapshotRevision } from './crew/snapshot-revision.ts';
import { answerUserQuestion, cancelUserQuestion } from './crew/user-input/answers.ts';
import { extractApplicationContext } from './crew/application-context/extraction.ts';
import { inspectApplicationForm } from './crew/application-context/form-inspection.ts';
import { createConversation, updateConversation } from './crew/conversations.ts';
import { chatSubmissionIdentity } from './crew/chat-submissions.ts';
import { deleteConversation } from './crew/delete-conversation.ts';
import {
  sendConversation,
  sendDelegation,
  updateRequest,
  stopConversationWork,
} from './crew/conversation-queue.ts';
import { continueConversation } from './crew/continuation.ts';
import { editMemory } from './crew/gateway/conversations.ts';
import type { DiagnosticSink, SkillPreview } from '@pitchcrew/core';
import {
  type AgentTask,
  type Card,
  type CardState,
  type ChatMessage,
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
import type { BrowserDriver } from '@pitchcrew/mcp/computer';
import { access, mkdir } from 'node:fs/promises';
import { createCrewContext } from './crew/context.ts';
import type { CrewContext, SnapshotOptions } from './crew/types.ts';
import { decideProfileProposal } from './profile-sources/proposals.ts';
import {
  deleteProfileNote,
  listProfileTrash,
  renameProfileNote,
  restoreProfileNote,
} from './profile-notes/index.ts';
import { assertProfileReady, changeProfile } from './profile-sources/mutation.ts';
import { updatePipelineReview } from './crew/pipeline/reviews.ts';
import {
  adoptDefaultInstructions,
  configureReviewedRole,
  dismissInstructionUpdate,
} from './crew/instruction-updates.ts';

import { deleteRoutine, routines, saveRoutine } from './crew/routines/index.ts';
import { runRoutine } from './crew/routines/run.ts';
import { startScheduler, tickRoutines } from './crew/routines/scheduler.ts';
import { runtimeRecommendation } from './crew/runtime-recommendations.ts';
import { checkRuntimesAfterStartup } from './crew/models.ts';
import { SkillUpdates } from './crew/skill-updates.ts';
import { externalCall } from './external/gateway.ts';
export const ensureDirectory = async (directory: string) => {
  await mkdir(directory, { recursive: true });
  await access(directory);
};

/** Public workspace API. Feature modules own the implementation and shared run context. */
export class CrewService {
  externalCall = (action: string, data: unknown) => externalCall(this.context, action, data);
  qualityAction = (data: unknown) => {
    return qualityUserAction(this.context, data);
  };
  private readonly submissionStarts = new Map<
    string,
    Promise<import('@pitchcrew/core').Approval>
  >();
  completeSubmission = (id: string, data: unknown) => completeSubmission(this.context, id, data);
  startSubmission = (id: string, data: unknown) => {
    const running = this.submissionStarts.get(id);
    if (running) return running;
    const task = startSubmission(this.context, id, data).finally(() =>
      this.submissionStarts.delete(id),
    );
    this.submissionStarts.set(id, task);
    return task;
  };
  private readonly context: CrewContext;
  chatSubmissionReceipt = (id: string, clientRequestId: string) =>
    chatSubmissionIdentity(this.context, id, clientRequestId);
  private readonly skillUpdates = new SkillUpdates();
  constructor(
    readonly directory: string,
    readonly daemonUrl: string,
    readonly mcpEntry: string,
    dev = false,
    browserLaunch?: (profile?: string) => Promise<BrowserDriver>,
    diagnostics?: DiagnosticSink,
    funnelUsage?: DiagnosticSink,
    boardOptions?: BoardOpenOptions,
  ) {
    this.context = createCrewContext(
      directory,
      daemonUrl,
      mcpEntry,
      dev,
      browserLaunch,
      diagnostics,
      funnelUsage,
      boardOptions,
    );
  }
  queue = () => {
    return workspaceQueue(this.context);
  };
  queueBoardAction = (data: unknown, onReused?: () => void) => {
    return queueBoardAction(this.context, data, onReused);
  };
  configureQueue = (data: unknown) => {
    return configureQueue(this.context, data);
  };
  updateQueue = (id: string, data: unknown) => {
    return updateQueue(this.context, id, data);
  };
  moveQueueRequest = (id: string, beforeId: string | null) => {
    return moveQueueRequest(this.context, id, beforeId);
  };
  get diagnostics() {
    return this.context.diagnostics;
  }
  answerUserQuestion = (id: string, data: unknown) => {
    return answerUserQuestion(this.context, id, data);
  };
  cancelUserQuestion = (id: string) => {
    return cancelUserQuestion(this.context, id);
  };
  createNextStep = (id: string, data: unknown) => acceptStep(this.context, id, data);
  createConversation = (data: unknown) => {
    return createConversation(this.context, data);
  };
  updateConversation = (id: string, data: unknown) => {
    return updateConversation(this.context, id, data);
  };
  deleteConversation = (id: string) => {
    return deleteConversation(this.context, id);
  };
  sendConversation = (id: string, data: unknown, onReused?: () => void) => {
    return sendConversation(this.context, id, data, { onReused });
  };
  delegateConversation = (id: string, data: unknown) => {
    return sendDelegation(this.context, id, data);
  };
  updateChatRequest = (id: string, data: unknown) => {
    return updateRequest(this.context, id, data);
  };
  stopConversation = (id: string, roleId?: string) => {
    stopConversationWork(this.context, id, roleId);
    return { ok: true };
  };
  continueConversation = (id: string) => {
    return continueConversation(this.context, id);
  };
  editMemory = (id: string, data?: unknown) => {
    return editMemory(this.context, id, data);
  };
  get board() {
    return this.context.board;
  }
  get onboarding() {
    return this.context.onboarding;
  }
  get packetRules() {
    return this.context.packetRules;
  }
  get connectors() {
    return this.context.connectors;
  }
  get profileOrganization() {
    return this.context.profileOrganization;
  }
  get profileSources() {
    return this.context.profileSources;
  }
  get jobSources() {
    return this.context.jobSources;
  }
  get detectors() {
    return this.context.detectors;
  }
  scanJobSources = (input: unknown) => {
    return this.context.jobSources.scan({ actor: 'user', input });
  };
  importProfileSource = (input: unknown): Promise<ProfileFile[]> => {
    assertProfileReady(this.context);
    return changeProfile(this.context, () => this.profileSources.import(input));
  };
  unlinkProfileSource = (id: string): Promise<void> => {
    assertProfileReady(this.context);
    return changeProfile(this.context, () => this.profileSources.unlink(id), {
      allowActive: true,
    });
  };
  watchProfileProject = (input: unknown) => {
    assertProfileReady(this.context);
    return changeProfile(this.context, () => this.profileSources.watchProject(input));
  };
  setProfileSourceWatching = (id: string, watching: boolean) => {
    return changeProfile(this.context, () => this.profileSources.setWatching(id, watching), {
      allowActive: true,
      recovery: true,
    });
  };
  decideProfileProposal = (id: string, input: unknown) => {
    return decideProfileProposal(this.context, id, input);
  };
  get computer() {
    return this.context.computer;
  }
  get capabilities() {
    return this.context.capabilities;
  }
  get controllers() {
    return this.context.controllers;
  }
  get runtimeMaintenance() {
    return this.context.runtimeMaintenance;
  }
  get runtimeSetup() {
    return this.context.runtimeSetup;
  }
  get runtimeAuth() {
    return this.context.runtimeAuth;
  }
  get runtimeConnections() {
    return this.context.runtimeConnections;
  }
  get runtimes() {
    return this.context.runtimes;
  }
  chatState = (): ChatStreamState => {
    return this.context.chatState();
  };
  chatUpdate = (includeMessages: boolean): ChatStreamUpdate => {
    return this.context.chatUpdate(includeMessages);
  };
  subscribeChat = (listener: (messagesChanged: boolean) => void): (() => void) => {
    return this.context.subscribeChat(listener);
  };
  initialize = (seedSkills?: boolean, deferRuntimeCheck?: boolean): Promise<void> => {
    return this.context.initialize(seedSkills, deferRuntimeCheck);
  };
  /** Starts the first runtime check after startup, once, and settles when it finishes. */
  checkRuntimesAfterStartup = (): Promise<void> => {
    return checkRuntimesAfterStartup(this.context);
  };
  detect = (): Promise<RuntimeInfo[]> => {
    return this.context.detect();
  };
  /** Settles after the first runtime check that follows startup; it never rejects. */
  runtimesChecked = (): Promise<void> => {
    return this.context.runtimeCheck ?? Promise.resolve();
  };
  runtimeModels = (id: RuntimeId, refresh?: boolean): Promise<RuntimeModelCatalog> => {
    return this.context.runtimeModels(id, refresh);
  };
  runtimeRecommendation = (id: RoleId) => {
    return runtimeRecommendation(this.context, id);
  };
  snapshotRevision = (options?: { live?: boolean }): Promise<string> => {
    return snapshotRevision(this.context, options);
  };
  snapshot = (options?: SnapshotOptions): Promise<Snapshot> => {
    return this.context.snapshot(options);
  };
  routines = () => {
    return routines(this.context);
  };
  saveRoutine = (data: unknown, id?: string) => {
    return saveRoutine(this.context, data, id);
  };
  runRoutine = (id: string, now?: Date) => {
    return runRoutine(this.context, id, now);
  };
  deleteRoutine = (id: string) => {
    return deleteRoutine(this.context, id);
  };
  startScheduler = (): void => {
    startScheduler(this.context);
  };
  tickRoutines = (now?: Date): Promise<boolean> => {
    return tickRoutines(this.context, now);
  };
  skills = (roleId?: RoleId): Skill[] => {
    return this.context.skills(roleId);
  };
  seedStarterSkills = (): Promise<Snapshot['starterSkillErrors']> => {
    return this.context.seedStarterSkills();
  };
  previewSkill = (url: string): Promise<SkillPreview> => {
    return this.context.previewSkill(url);
  };
  previewSkillUpdate = (id: string) => {
    return this.skillUpdates.preview(this.context, id);
  };
  checkSkillUpdates = (automatic: boolean) => {
    return this.context.skillUpdateChecks.check(this.context, automatic);
  };
  configureSkillUpdates = (automatic: boolean) => {
    this.context.skillUpdateChecks.setAutomatic(automatic);
    return this.context.skillUpdateChecks.current(this.context);
  };
  dismissSkillUpdate = (id: string, revision: string) => {
    return this.context.skillUpdateChecks.dismiss(this.context, id, revision);
  };
  approveSkillUpdate = (id: string, previewId: string) => {
    return this.skillUpdates.approve(this.context, id, previewId);
  };
  saveSkill = (data: unknown, id?: string, actor?: 'user' | 'system'): Skill => {
    return this.context.saveSkill(data, id, actor);
  };
  deleteSkill = (id: string): { ok: boolean } => {
    return this.context.deleteSkill(id);
  };
  createRole = (data: unknown): Promise<Role> => {
    return this.context.createRole(data);
  };
  retireRole = (id: RoleId): Promise<Role> => {
    return this.context.retireRole(id);
  };
  restoreRole = (id: RoleId): Promise<Role> => {
    return this.context.restoreRole(id);
  };
  configureRole = (id: RoleId, data: unknown): Promise<Role> => {
    return configureReviewedRole(this.context, id, data);
  };
  /** User-only: replace a default role's instructions with the reviewed new default. */
  adoptDefaultInstructions = (id: RoleId, data: unknown): Promise<Role> => {
    return adoptDefaultInstructions(this.context, id, data);
  };
  /** User-only: keep the current instructions and hide this default revision. */
  dismissInstructionUpdate = (id: RoleId, data: unknown) => {
    return dismissInstructionUpdate(this.context, id, data);
  };
  createCard = (data: unknown): Card => {
    return this.context.createCard(data);
  };
  moveCard = (id: string, state: CardState): Card => {
    return this.context.moveCard(id, state);
  };
  saveProfile = (name: string, content: string, baseline?: string | null) => {
    return this.context.saveProfile(name, content, baseline);
  };
  renameProfileNote = (input: unknown) => {
    return renameProfileNote(this.context, input);
  };
  deleteProfileNote = (name: unknown) => {
    return deleteProfileNote(this.context, name);
  };
  listProfileTrash = () => {
    return listProfileTrash(this.context);
  };
  restoreProfileNote = (input: unknown) => {
    return restoreProfileNote(this.context, input);
  };
  loadExamples = (): Promise<void> => {
    return this.context.loadExamples();
  };
  startDeepReview = (cardId: string, input: unknown = {}) => {
    return startDeepReview(this.context, cardId, input);
  };
  startRun = (cardId: string, roleId: RoleId, task?: AgentTask): Promise<Run> => {
    return this.context.startRun(cardId, roleId, task);
  };
  extractApplicationContext = (cardId: string, roleId: RoleId): Promise<Run> => {
    return extractApplicationContext(this.context, cardId, roleId);
  };
  inspectApplicationForm = (cardId: string, roleId: RoleId) => {
    return inspectApplicationForm(this.context, cardId, roleId);
  };
  startApplicationDraft = (cardId: string, roleId: RoleId): Promise<Run> => {
    return this.context.startRun(cardId, roleId, undefined, undefined, true);
  };
  applyResult = (
    cardId: string,
    role: Role,
    data: unknown,
    profile?: ProfileFile[],
    signal?: AbortSignal,
  ): Promise<void> => {
    return this.context.applyResult(cardId, role, data, profile, signal);
  };
  cancelRun = (id: string): void => {
    return this.context.cancelRun(id);
  };
  addMessage = (
    threadId: ChatMessage['threadId'],
    from: ChatMessage['from'],
    to: ChatMessage['to'],
    content: string,
    cardId: string | null,
    runId: string | null,
    id?: string,
  ): ChatMessage => {
    return this.context.addMessage(threadId, from, to, content, cardId, runId, id);
  };
  sendChat = (roleId: RoleId, data: unknown): Promise<Run> => {
    return this.context.sendChat(roleId, data);
  };
  updatePipelineReview = (input: unknown) => {
    return updatePipelineReview(this.context, input, 'user');
  };
  decideProposal = (id: string, approved: boolean): Promise<RoleProposal> => {
    return this.context.decideProposal(id, approved);
  };
  decideSkillProposal = (id: string, approved: boolean): SkillProposal => {
    return this.context.decideSkillProposal(id, approved);
  };
  exportPacket = (id: string): Promise<string> => {
    return this.context.exportPacket(id, undefined, () =>
      this.context.funnelUsage?.record('packet_exported', {}),
    );
  };
  agentCall = (
    token: string,
    action: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    return this.context.agentCall(token, action, data);
  };
  close = (): Promise<void> => {
    return this.context.close();
  };
}
