import { useDirtyNotification } from '@/hooks/useDirtyNotification.ts';
import { api } from '@/api.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import type { ExtractedJob } from '@pitchcrew/core';
import { useEffect, useRef, useState } from 'react';
import { briefContent, briefRoles, deriveBriefState } from '../brief-state.ts';
import {
  briefFromContext,
  briefSummary,
  cardVersion,
  emptyBrief,
  normalizedBrief,
} from '../helpers.ts';
import type { ApplicationBriefProps, ContextResponse } from '../types.ts';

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
  const [saving, setSaving] = useState(false);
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
  const state = deriveBriefState({
    card,
    version,
    latest,
    loaded,
    draft,
    editing,
    busy,
    readError,
    error,
  });
  useDirtyNotification(state.dirty, onDirtyChange);
  const { available, formAgents, defaultRoleId, defaultFormRoleId, reviewer } = briefRoles(
    roles,
    runtimes,
  );
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [formRoleId, setFormRoleId] = useState(defaultFormRoleId);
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
    setSaving(true);
    try {
      await action(`/cards/${card.id}/${path}`, 'POST', body, message);
      editingRef.current = false;
      setEditing(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Action failed.');
    } finally {
      savingRef.current = false;
      setSaving(false);
      retry((value) => value + 1);
    }
  };
  // Footer and inline buttons share this action; a second press during a save is ignored.
  const confirm = () =>
    state.current &&
    !state.confirmationHint &&
    !savingRef.current &&
    perform(
      'application-context/confirm',
      {
        sourceRevision: state.current.sourceRevision,
        expectedRevision: state.current.context?.revision ?? null,
        context: normalizedBrief(draft),
      },
      'Application brief confirmed',
    );
  const extract = () =>
    perform('application-context/extract', { roleId }, 'Source extraction started');
  const inspectForm = async (nextRoleId: string = formRoleId) => {
    setError('');
    try {
      const result = (await action(
        `/cards/${card.id}/application-form/inspect`,
        'POST',
        { roleId: nextRoleId },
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
  const reviewPacket = () =>
    reviewer &&
    action(
      '/queue/actions',
      'POST',
      { cardId: card.id, roleId: reviewer.id, action: 'review' },
      'Packet review queued',
    );
  return {
    draft,
    summary: briefSummary(draft, card, !editing && !!state.current && state.confirmed),
    setDraft,
    loaded,
    current: state.current,
    error: state.error,
    failed: state.failed,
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
    saving,
    available,
    formAgents,
    formRoleId,
    setFormRoleId,
    inspectForm,
    roleId,
    setRoleId,
    confirm,
    confirmDisabled: state.confirmDisabled,
    confirmationHint: state.confirmationHint,
    extract,
    startDraft,
    reviewPacket,
    reviewer,
    confirmed: state.confirmed,
    disabled: state.disabled,
  };
};
