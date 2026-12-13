import { useRef, useState } from 'react';
import { composerSuggestions } from '@/ChatComposer/helpers.ts';
import { useChatAttachments } from '@/ChatView/hooks/useChatAttachments.ts';
import { useComposerDraft } from '@/ChatView/hooks/useComposerDraft.ts';
import { runtimeUsable } from '@/lib/runtimes.ts';
import { useThreadFrame } from '../context.ts';
import { useDraftTarget } from './target.ts';
import { startThread, useStarting } from './start.ts';

export const useDraft = (agent?: string) => {
  const { app, card, draft } = useThreadFrame();
  const { data } = app;
  const roles = data.roles.filter((role) => !role.retiredAt);
  const ready = roles.filter((role) => role.enabled && runtimeUsable(data.runtimes, role.runtime));
  const initial = roles.find((role) => role.id === agent) ?? ready[0] ?? roles[0];
  const draftKey =
    (card && draft ? 'new-thread:' : 'draft:') + (card?.id ?? '') + ':' + (agent ?? '');
  const target = useDraftTarget(draftKey, initial?.id);
  const { participants, lead, name } = target;
  const job = card?.id;
  const [error, setError] = useState('');
  const pending = useStarting(draftKey);
  const [options, setOptions] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLDivElement>(null);
  const role = roles.find((r) => r.id === lead);
  const composer = useComposerDraft(draftKey);
  const attachments = useChatAttachments(draftKey, setError);
  const eligible =
    !!role &&
    participants.includes(role.id) &&
    ready.includes(role) &&
    (!job || data.cards.some((c) => !c.deletedAt && c.id === job)) &&
    participants.every((id) => roles.some((r) => r.id === id));
  const canSend =
    eligible && !pending && !app.working && (!!composer.draft.trim() || !!attachments.files.length);
  const send = async () => {
    if (!canSend) return;
    const location = app.router.state.location;
    setError('');
    try {
      const id = await startThread(draftKey, app.action, participants, lead, job || null, name);
      if (!id) return;
      if (app.router.state.location.href === location.href)
        await app.router.navigate({ to: '/chat/$thread', params: { thread: id }, replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start a thread.');
    }
  };
  const suggestions = composerSuggestions(
    data.roles,
    data.skills,
    participants,
    composer.draft,
    !!card,
    (r) => (ready.includes(r) ? undefined : 'Unavailable'),
  ).filter((item) => item.action !== 'delegate' && item.action !== 'job');
  return {
    app,
    card,
    roles,
    ...target,
    error,
    pending,
    options,
    setOptions,
    file,
    attach: () => file.current?.click(),
    input,
    role,
    draftKey,
    ...composer,
    ...attachments,
    eligible,
    canSend,
    send,
    suggestions,
  };
};
export type DraftModel = ReturnType<typeof useDraft>;
