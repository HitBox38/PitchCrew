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
import Database from 'better-sqlite3';

/** An event's envelope, without its data: what Activity lists for a job. */
export type HistoryEntry = Pick<BoardEvent, 'id' | 'kind' | 'actor' | 'message' | 'createdAt'>;

export interface BoardContext {
  filename: string;
  db: Database.Database;
  /** 1 stores run and card sub-documents as blobs (v45); 0 writes inline v44 events. */
  format: import('./format.ts').BoardFormat;
  /** The file's device and inode when it opened; absent for a board with no file. */
  opened?: { dev: bigint; ino: bigint };
  /** Whether an undeclared status move is refused or saved with a warning. */
  lifecycleMode: import('./lifecycle.ts').LifecycleMode;
  /** Undeclared moves already reported by this board, one entry per edge. */
  lifecycleReports: Set<string>;
  /** Told once per reported edge, after the warning, so the daemon can record a diagnostic. */
  onLifecycleReport?: (violation: import('@pitchcrew/core').LifecycleError) => void;
  close(): void;
  list<T>(kind: BoardEvent['kind']): T[];
  get<T>(kind: BoardEvent['kind'], id: string): T;
  record(
    kind: BoardEvent['kind'],
    data: BoardEvent['data'],
    actor: string,
    message: string,
  ): BoardEvent;
  events(limit?: number): BoardEvent[];
  history(entityId: string, before?: number, limit?: number): BoardEvent[];
  historyEntries(entityId: string, before?: number, limit?: number): HistoryEntry[];
  rebuild(): void;
  createCard(input: CardInput, sample?: boolean, actor?: string): Card;
  updateCard(
    id: string,
    patch: Partial<
      Pick<
        Card,
        | 'packet'
        | 'feedback'
        | 'fit'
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
  ): Card;
  move(id: string, state: CardState, actor: string, message?: string): Card;
  crewMove(next: Card, actor: string, message: string): Card;
  requestApproval(
    cardId: string,
    artifacts?: PacketArtifact[],
    documentVerification?: Approval['documentVerification'],
    actor?: string,
  ): Approval;
  decideApproval(id: string, approved: boolean): Approval;
  consumeApproval(id: string, cardId: string, digest: string): Packet;
  hasActiveRun(cardId: string): boolean;
  seedRoles(
    runtime?: RuntimeId,
    enabled?: boolean,
    configurations?: ReadonlyMap<string, RuntimeConfiguration>,
  ): void;
  defaultInstructionStatuses(): DefaultInstructionStatus[];
  instructionStatusCache?: { eventId: number; statuses: DefaultInstructionStatus[] };
}
