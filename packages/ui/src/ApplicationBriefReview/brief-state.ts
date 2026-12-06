import { hasApplicationControls } from '@pitchcrew/core/form-requirements';
import { briefRevisionConfirmed, snapshotBriefConfirmed } from '@/lib/job-step.ts';
import { isolatesApplications } from '@/lib/runtimes.ts';
import type { Card, ExtractedJob, Role, RuntimeInfo } from '@pitchcrew/core';
import {
  briefConfirmationBlocker,
  briefFromContext,
  normalizedBrief,
  readVersion,
} from './helpers.ts';
import type { ContextResponse } from './types.ts';

/** What the editor works from, without the version: a tag edit rereads the same brief. */
export const briefContent = (read: ContextResponse | null) =>
  JSON.stringify(
    read && { ...read, updatedAt: null, storedRevision: null, formAssessmentId: null },
  );

export const briefRoles = (roles: Role[], runtimes: readonly RuntimeInfo[] | undefined) => {
  const available = roles.filter(
    (role) => role.enabled && !role.retiredAt && isolatesApplications(runtimes ?? [], role.runtime),
  );
  const formAgents = roles.filter(
    (role) =>
      role.enabled &&
      !role.retiredAt &&
      role.capabilities?.computerUse &&
      role.capabilities.assessForms,
  );
  const defaultRoleId =
    available.find((role) => role.workflow === 'writer' || role.id === 'writer')?.id ??
    available[0]?.id ??
    '';
  const defaultFormRoleId =
    formAgents.find((role) => role.id === 'submitter')?.id ?? formAgents[0]?.id ?? '';
  const reviewer = available.find(
    (role) => role.workflow === 'reviewer' || (!role.workflow && role.id === 'reviewer'),
  );
  return { available, formAgents, defaultRoleId, defaultFormRoleId, reviewer };
};

export const deriveBriefState = ({
  card,
  version,
  latest,
  loaded,
  draft,
  editing,
  busy,
  readError,
  error,
}: {
  card: Card;
  version: string;
  latest: ContextResponse | null;
  loaded: ContextResponse | null;
  draft: ExtractedJob;
  editing: boolean;
  busy: boolean;
  readError: { version: string; message: string } | null;
  error: string;
}) => {
  const dirty = Boolean(
    editing &&
    loaded &&
    JSON.stringify(normalizedBrief(draft)) !==
      JSON.stringify(normalizedBrief(briefFromContext(loaded))),
  );
  // Only a read of the saved version is used; until one arrives the brief is loading.
  const current = latest && readVersion(latest) === version ? latest : null;
  const failed = !current && readError?.version === version;
  const changed = editing && !busy && !!current && briefContent(current) !== briefContent(loaded);
  const notice = changed
    ? 'The brief changed while you were editing. Cancel editing to load its current version.'
    : '';
  const confirmationHint =
    (changed && 'Cancel editing to load the current brief.') ||
    briefConfirmationBlocker({ loaded: current, draft, busy, linked: Boolean(card.url) });
  // Until a current brief loads, the saved card answers as it does on the board.
  const confirmed = current
    ? Boolean(
        current.formCurrent &&
        current.context?.sourceRevision === current.sourceRevision &&
        briefRevisionConfirmed(current.context),
      )
    : snapshotBriefConfirmed(card);
  return {
    dirty,
    current,
    failed,
    confirmationHint,
    confirmDisabled: Boolean(confirmationHint),
    confirmed,
    error: (failed && readError?.message) || notice || error,
    disabled: busy || !current,
  };
};

export const formPreparationState = ({
  card,
  draftForm,
  loadedForm,
  editing,
  hasEditJob,
}: {
  card: Card;
  draftForm: ExtractedJob['form'];
  loadedForm: ExtractedJob['form'] | null;
  editing: boolean;
  hasEditJob: boolean;
}) => {
  const inspected = draftForm?.status === 'inspected';
  const latest = card.formAssessments?.at(-1);
  const hasUrl = Boolean(card.url);
  return {
    latest,
    selectors: latest?.fields.map((field) => field.selector),
    showInspectAgain: inspected && hasUrl && !editing,
    showAddLink: !hasUrl && hasEditJob,
    showEmptyFailure: Boolean(latest && !hasApplicationControls(latest.fields)),
    showRequirements: hasUrl || Boolean(draftForm),
    showInspect: hasUrl && !inspected,
    showAddLinkNote: !hasUrl && !hasEditJob,
    showManualChoice: editing && !loadedForm && hasUrl,
    manualChecked: draftForm?.status === 'manual',
    showManualNote: draftForm?.status === 'manual',
  };
};
