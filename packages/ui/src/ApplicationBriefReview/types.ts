import type { Card, ExtractedJob, Role } from '@pitchcrew/core';
import type { useApplicationBrief } from './hooks/useApplicationBrief.ts';

export interface ApplicationBriefReviewProps {
  card: Card;
  model: ReturnType<typeof useApplicationBrief>;
  comparing?: boolean;
  onCompare?: (open: boolean) => void;
  /** Opens Edit job, where an application link can be added. */
  onEditJob?: () => void;
  /** Brief actions the dock already offers, so the column doesn't repeat them. */
  dockOffers?: { extract: boolean; write: boolean };
  /** Whether the sheet's posting text has loaded or failed; Compare shows which. */
  posting: { ready: boolean; error: boolean };
}
export interface ApplicationBriefProps {
  card: Card;
  roles: Role[];
  busy: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onInspection?: (threadId: string) => void;
}
export interface ContextResponse {
  sourceRevision: string;
  context: Card['applicationContext'] | null;
  flagged: ExtractedJob['flagged'];
  form: ExtractedJob['form'] | null;
  formCurrent: boolean;
  /** The saved job version this read describes. */
  updatedAt: string;
  /** The job source revision saved with the card, when it has one; it outlasts unrelated writes. */
  storedRevision?: string | null;
  formAssessmentId: string | null;
}
