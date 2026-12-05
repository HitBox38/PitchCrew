import type { PacketArtifact } from '@pitchcrew/core';
import {
  type Approval,
  type BoardEvent,
  type Card,
  type CardInput,
  type CardState,
  type DefaultInstructionStatus,
  type Packet,
  type RuntimeId,
  type RuntimeConfiguration,
} from '@pitchcrew/core';
import { createBoardContext, type BoardOpenOptions } from './board/context.ts';
import type { LifecycleMode } from './board/lifecycle.ts';
import type { BoardContext, HistoryEntry } from './board/types.ts';

export type { LifecycleMode } from './board/lifecycle.ts';
export type { BoardOpenOptions } from './board/context.ts';

export { digestPacket, digestArtifacts } from './board/helpers.ts';
export { currentExportApproval, exportApprovalRequest } from './board/approvals.ts';
export {
  conversationReviewPage,
  deepReviewDetail,
  deepReviewSecondOpinionVerdicts,
  listDeepReviews,
} from './board/deep-reviews.ts';
export { setCardStatus } from './board/manual-status.ts';
export { readSubmissionAttempts } from './board/submission-attempts.ts';
export {
  jobSourceRevision,
  assertExtractedContext,
  assertConfirmedContext,
  assertReviewedContext,
  saveApplicationContext,
} from './board/application-context.ts';
export {
  searchApplications,
  registerExternalApplication,
  isLikelyDuplicateApplication,
  registerExistingExternalSubmission,
  decideTrackingSignal,
  linkTrackingThread,
  unlinkTrackingThread,
  refreshTrackingSignal,
  updateTrackingIdentifier,
  latestTrackingTime,
  trackingConflict,
  applyTrackingSignal,
  completeTrackingMessage,
} from './board/tracking.ts';
export {
  setCardWeight,
  addCardLesson,
  removeCardLesson,
  mergeTags,
  boardInsights,
  staleSubmissions,
  markStaleSubmissions,
} from './board/learning.ts';
export { previewApplicationImport, applyApplicationImport } from './board/imports.ts';
export { convertLegacyTracker } from './board/legacy-tracker.ts';
export {
  discoveryKeys,
  isKnownPosting,
  postingMatches,
  recordDiscoveredLeads,
  recordLinkedJob,
  recordLinkedJobIfNew,
  type DiscoveredPosting,
} from './board/discovery.ts';
export { defaultInstructionHistory } from './board/default-instruction-history.ts';
export { instructionStatus } from './board/default-instructions.ts';
export { defaultRoles } from './board/default-roles.ts';
export { changeJobState, deleteJob } from './board/job-management.ts';
export { updateJobDetails } from './board/job-details.ts';
export { editJob } from './board/job-edit.ts';
export { assertJobLinkRefresh, saveReadJobLink } from './board/job-link-refresh.ts';
export { instructionRevision, normalizeInstructions } from './board/instruction-revisions.ts';
export {
  runsWithStatus,
  tasksWithStatus,
  runsForCard,
  runsForThread,
  runsForDeepReview,
  findRun,
  findRunAdmission,
  runHeaders,
} from './board/runs.ts';
export class Board {
  private readonly context: BoardContext;
  constructor(filename: string, options?: BoardOpenOptions) {
    this.context = createBoardContext(filename, options);
  }
  get db() {
    return this.context.db;
  }
  /** 1 stores run and card sub-documents as blobs (v45); 0 is a not-yet-migrated inline board. */
  get format() {
    return this.context.format;
  }
  /** The board file's device and inode when it opened. */
  get opened() {
    return this.context.opened;
  }
  /** How undeclared status moves are handled: refused, saved with a warning, or unchecked. */
  get lifecycleMode() {
    return this.context.lifecycleMode;
  }
  set lifecycleMode(mode: LifecycleMode) {
    this.context.lifecycleMode = mode;
  }
  /** Called once per undeclared move saved in report mode, after the stderr warning. */
  set onLifecycleReport(listener: BoardContext['onLifecycleReport']) {
    this.context.onLifecycleReport = listener;
  }
  close = (): void => {
    return this.context.close();
  };
  list = <T>(kind: BoardEvent['kind']): T[] => {
    return this.context.list<T>(kind);
  };
  get = <T>(kind: BoardEvent['kind'], id: string): T => {
    return this.context.get<T>(kind, id);
  };
  record = (
    kind: BoardEvent['kind'],
    data: BoardEvent['data'],
    actor: string,
    message: string,
  ): BoardEvent => {
    return this.context.record(kind, data, actor, message);
  };
  events = (limit?: number): BoardEvent[] => {
    return this.context.events(limit);
  };
  history = (entityId: string, before?: number, limit?: number): BoardEvent[] => {
    return this.context.history(entityId, before, limit);
  };
  historyEntries = (entityId: string, before?: number, limit?: number): HistoryEntry[] => {
    return this.context.historyEntries(entityId, before, limit);
  };
  rebuild = (): void => {
    return this.context.rebuild();
  };
  createCard = (input: CardInput, sample?: boolean, actor?: string): Card => {
    return this.context.createCard(input, sample, actor);
  };
  updateCard = (
    id: string,
    patch: Partial<
      Pick<
        Card,
        | 'packet'
        | 'feedback'
        | 'fit'
        | 'packetFit'
        | 'owner'
        | 'formAssessments'
        | 'submissionAttempts'
        | 'applicationContext'
        | 'packetContextRevision'
        | 'packetReview'
        | 'packetChanges'
        | 'detectorAdvisories'
      >
    >,
    actor: string,
    message: string,
  ): Card => {
    return this.context.updateCard(id, patch, actor, message);
  };
  move = (id: string, state: CardState, actor: string, message?: string): Card => {
    return this.context.move(id, state, actor, message);
  };
  /** Saves a job crew work moved, checked against the workflow graph plus its rework moves. */
  crewMove = (next: Card, actor: string, message: string): Card => {
    return this.context.crewMove(next, actor, message);
  };
  requestApproval = (
    cardId: string,
    artifacts?: PacketArtifact[],
    reports?: Approval['documentVerification'],
    actor?: string,
  ): Approval => {
    return this.context.requestApproval(cardId, artifacts, reports, actor);
  };
  decideApproval = (id: string, approved: boolean): Approval => {
    return this.context.decideApproval(id, approved);
  };
  consumeApproval = (id: string, cardId: string, digest: string): Packet => {
    return this.context.consumeApproval(id, cardId, digest);
  };
  hasActiveRun = (cardId: string): boolean => {
    return this.context.hasActiveRun(cardId);
  };
  seedRoles = (
    runtime?: RuntimeId,
    enabled?: boolean,
    configurations?: ReadonlyMap<string, RuntimeConfiguration>,
  ): void => {
    return this.context.seedRoles(runtime, enabled, configurations);
  };
  /** Read-only comparison of seeded default roles with the current default instructions. */
  defaultInstructionStatuses = (): DefaultInstructionStatus[] => {
    return this.context.defaultInstructionStatuses();
  };
}
export {
  messageHistoryRevision,
  messageThreads,
  notificationMessages,
  workspaceMessages,
  type MessageThread,
} from './board/workspace-messages.ts';
export { fixedRead } from './board/fixed-read.ts';
export {
  blobRefSql,
  decodeStoredEvent,
  isBlobRef,
  resolveStoredValue,
  runSkills,
  type BlobCache,
} from './board/blobs.ts';
export {
  BoardFormatError,
  BoardRecoveryError,
  BoardStorageError,
  blobFormatVersion,
  inlineEventVersion,
  type BoardFormat,
} from './board/format.ts';
export {
  migrationAttemptFile,
  migrationFailureFile,
  prepareBoard,
  retainMigrationBackup,
  type MigrationStep,
  type PrepareBoardOptions,
  type PreparedBoard,
} from './board/migration.ts';
export {
  acknowledgeStorageNotice,
  backupFile,
  backupRetentionMs,
  boardFile,
  candidateFile,
  compactedDetail,
  readMigrationRecord,
  storageNotice,
  type MigrationRecord,
  type StorageNotice,
} from './board/migration-record.ts';
export { findStoredEntity } from './board/events.ts';
export { conversationHistory, searchConversationMessages } from './board/conversation-history.ts';
