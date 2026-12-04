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

/** The saved job version a brief was read from: every posting, brief or form write changes it. */
const cardVersion = (card: Card) => `${card.updatedAt}|${card.formAssessments?.at(-1)?.id ?? ''}`;
const readVersion = (read: ContextResponse) => `${read.updatedAt}|${read.formAssessmentId ?? ''}`;
/** What the editor works from, without the version: a tag edit rereads the same brief. */
const briefContent = (read: ContextResponse | null) =>
  JSON.stringify(read && { ...read, updatedAt: null, formAssessmentId: null });

export const useApplicationBrief = ({
  card,
  roles,
  busy,
  onDirtyChange,
  onInspection,
}: ApplicationBriefProps) => {
  const action = useWorkspaceStore((state) => state.action);
  const runtimes = useWorkspaceStore((state) => state.data?.runtimes);
  // The newest read, and the one the editor and summary show; they differ only while editing.
  const [latest, setLatest] = useState<ContextResponse | null>(null);
  const [loaded, setLoaded] = useState<ContextResponse | null>(null);
  const [draft, setDraft] = useState<ExtractedJob>(emptyBrief);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState<{ version: string; message: string } | null>(null);
  const [attempt, retry] = useState(0);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  const loadedRef = useRef(loaded);
  const savingRef = useRef(false);
  const version = cardVersion(card);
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
  // One read per saved version (and per Retry or save); a newer request cancels an older one.
  useEffect(() => {
    let cancelled = false;
    void api<ContextResponse>(`/cards/${card.id}/application-context`)
      .then((result) => {
        if (cancelled) return;
        setLatest(result);
        // An open editor keeps its baseline unless the brief itself is unchanged.
        if (editingRef.current && briefContent(result) !== briefContent(loadedRef.current)) return;
        setLoaded(result);
        if (!editingRef.current) setDraft(briefFromContext(result));
      })
      .catch((failure) => {
        if (!cancelled)
          setReadError({
            version,
            message: failure instanceof Error ? failure.message : 'Could not load the brief.',
          });
      });
    return () => {
      cancelled = true;
    };
  }, [card.id, version, attempt]);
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
      retry((value) => value + 1);
    }
  };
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
  // Footer and inline buttons share this action; a second press during a save is ignored.
  const confirm = () =>
    current &&
    !confirmationHint &&
    !savingRef.current &&
    perform(
      'application-context/confirm',
      {
        sourceRevision: current.sourceRevision,
        expectedRevision: current.context?.revision ?? null,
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
    error: (failed && readError?.message) || notice || error,
    failed,
    retry: () => {
      setError('');
      setReadError(null);
      retry((value) => value + 1);
    },
    editing,
    setEditing,
    // Leaving the editor adopts the newest read; a stale one is replaced by the read under way.
    cancelEditing: () => {
      setLoaded(latest);
      setDraft(latest ? briefFromContext(latest) : emptyBrief());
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
