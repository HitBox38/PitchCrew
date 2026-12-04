import { useDirtyNotification } from '@/hooks/useDirtyNotification.ts';
import { api } from '@/api.ts';
import { briefRevisionConfirmed, snapshotBriefConfirmed } from '@/lib/job-step.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { isolatesApplications } from '@/lib/runtimes.ts';
import type { Card, ExtractedJob } from '@pitchcrew/core';
import { useEffect, useRef, useState } from 'react';
import {
  briefConfirmationBlocker,
  briefFromContext,
  emptyBrief,
  normalizedBrief,
} from '../helpers.ts';
import type { ApplicationBriefProps, ContextResponse } from '../types.ts';

const briefKey = (context: Card['applicationContext'] | null) =>
  context ? [context.revision, context.confirmedRevision, context.confirmedAt].join() : '';

export const useApplicationBrief = ({
  card,
  roles,
  busy,
  onDirtyChange,
  onInspection,
}: ApplicationBriefProps) => {
  const action = useWorkspaceStore((state) => state.action);
  const runtimes = useWorkspaceStore((state) => state.data?.runtimes);
  const [loaded, setLoaded] = useState<ContextResponse | null>(null);
  const [draft, setDraft] = useState<ExtractedJob>(emptyBrief);
  const [error, setError] = useState('');
  // The last read's failure, kept apart from action errors: only a failed read offers Retry.
  const [readError, setReadError] = useState('');
  const [attempt, retry] = useState(0);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  // The baseline both reads compare against: the effect's refetch and `perform`'s save.
  const loadedRef = useRef(loaded);
  const savingRef = useRef(false);
  // The posting arrives after the sheet opens, so it is not in the key. Every source change writes
  // a new `updatedAt`, which refetches; an unchanged result is ignored below.
  const sourceKey = JSON.stringify([
    card.company,
    card.title,
    card.location,
    card.salary,
    card.url,
    card.formAssessments?.at(-1)?.id,
  ]);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  useEffect(() => {
    loadedRef.current = loaded;
  }, [loaded]);
  const dirty = Boolean(
    editing &&
    loaded &&
    JSON.stringify(normalizedBrief(draft)) !==
      JSON.stringify(normalizedBrief(briefFromContext(loaded))),
  );
  useDirtyNotification(dirty, onDirtyChange);
  const available = roles.filter(
    (role) => role.enabled && !role.retiredAt && isolatesApplications(runtimes ?? [], role.runtime),
  );
  const [roleId, setRoleId] = useState(
    () =>
      available.find((role) => role.workflow === 'writer' || role.id === 'writer')?.id ??
      available[0]?.id ??
      '',
  );
  const formAgents = roles.filter(
    (role) =>
      role.enabled &&
      !role.retiredAt &&
      role.capabilities?.computerUse &&
      role.capabilities.assessForms,
  );
  const [formRoleId, setFormRoleId] = useState(
    () => formAgents.find((role) => role.id === 'submitter')?.id ?? formAgents[0]?.id ?? '',
  );
  useEffect(() => {
    let cancelled = false;
    void api<ContextResponse>(`/cards/${card.id}/application-context`)
      .then((result) => {
        if (cancelled) return;
        setReadError('');
        if (savingRef.current) return;
        // A tag edit or status move refetches the same brief; that is no change to the open editor.
        if (JSON.stringify(result) === JSON.stringify(loadedRef.current)) return;
        if (editingRef.current) {
          setError(
            'The brief changed while you were editing. Close and reopen the job to review its current version.',
          );
          return;
        }
        setLoaded(result);
        setDraft(briefFromContext(result));
      })
      .catch((failure) => {
        if (!cancelled)
          setReadError(failure instanceof Error ? failure.message : 'Could not load the brief.');
      });
    return () => {
      cancelled = true;
    };
  }, [
    card.id,
    card.applicationContext?.revision,
    card.applicationContext?.confirmedAt,
    card.updatedAt,
    sourceKey,
    attempt,
  ]);
  const perform = async (path: string, body: unknown, message: string) => {
    setError('');
    savingRef.current = true;
    try {
      await action(`/cards/${card.id}/${path}`, 'POST', body, message);
      editingRef.current = false;
      setEditing(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Action failed.');
    } finally {
      savingRef.current = false;
      // Reads have one path, the effect, whose newest request replaces any older one.
      retry((value) => value + 1);
    }
  };
  // A posting edit clears the saved brief, so a response that no longer matches the saved card,
  // or whose refresh failed, decides no facts and opens no editor until a read succeeds.
  const current =
    loaded && !readError && briefKey(loaded.context) === briefKey(card.applicationContext)
      ? loaded
      : null;
  const confirmationHint =
    (!current && (readError || error)) ||
    briefConfirmationBlocker({ loaded: current, draft, busy, linked: Boolean(card.url) });
  // Footer and inline buttons share this action; a second press during a save is ignored.
  const confirm = () =>
    loaded &&
    !confirmationHint &&
    !savingRef.current &&
    perform(
      'application-context/confirm',
      {
        sourceRevision: loaded.sourceRevision,
        expectedRevision: loaded.context?.revision ?? null,
        context: normalizedBrief(draft),
      },
      'Application brief confirmed',
    );
  const extract = () =>
    perform('application-context/extract', { roleId }, 'Source extraction started');
  const inspectForm = async (roleId: string = formRoleId) => {
    setError('');
    try {
      const result = (await action(
        `/cards/${card.id}/application-form/inspect`,
        'POST',
        { roleId },
        'Form inspection queued',
      )) as { threadId: string };
      onInspection?.(result.threadId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not start form inspection.');
    }
  };
  const startDraft = () =>
    action(
      '/queue/actions',
      'POST',
      { cardId: card.id, roleId, action: 'draft' },
      'Application draft queued',
    );
  const reviewer = available.find(
    (role) => role.workflow === 'reviewer' || (!role.workflow && role.id === 'reviewer'),
  );
  const reviewPacket = () =>
    reviewer &&
    action(
      '/queue/actions',
      'POST',
      { cardId: card.id, roleId: reviewer.id, action: 'review' },
      'Packet review queued',
    );
  // Until a current brief loads, the saved card answers as it does on the board.
  const confirmed = current
    ? Boolean(
        current.formCurrent &&
        current.context?.sourceRevision === current.sourceRevision &&
        briefRevisionConfirmed(current.context),
      )
    : snapshotBriefConfirmed(card);
  return {
    draft,
    setDraft,
    loaded,
    current,
    error: readError || error,
    failed: Boolean(readError),
    retry: () => {
      setError('');
      setReadError('');
      retry((value) => value + 1);
    },
    editing,
    setEditing,
    cancelEditing: () => {
      setDraft(loaded ? briefFromContext(loaded) : emptyBrief());
      setEditing(false);
    },
    available,
    formAgents,
    formRoleId,
    setFormRoleId,
    inspectForm,
    roleId,
    setRoleId,
    confirm,
    confirmDisabled: Boolean(confirmationHint),
    confirmationHint,
    extract,
    startDraft,
    reviewPacket,
    reviewer,
    confirmed,
    disabled: busy || !current,
  };
};
