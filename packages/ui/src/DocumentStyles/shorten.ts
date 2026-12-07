import type { Card, Snapshot } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';
import { offerComposerDraft } from '@/ChatView/composer-state.ts';

export const shortenResumePrompt =
  'Please shorten this job’s resume to one readable page. Keep the strongest supported experience for the role and show me the revised draft.';

export const styleWriter = (card: Card, roles: Snapshot['roles']) =>
  roles.find((role) => role.id === card.documentStyleOffer?.roleId) ??
  roles.find((role) => role.id === 'writer');

export const prepareShortenDraft = async (card: Card, data: Snapshot, action: Action) => {
  const writer = styleWriter(card, data.roles);
  if (!writer) return;
  let thread = data.conversations?.find(
    (item) => !item.deletedAt && item.cardId === card.id && item.participants.includes(writer.id),
  )?.id;
  if (!thread) {
    const created = (await action('/conversations', 'POST', {
      title: `Resume · ${card.company}`.slice(0, 120),
      cardId: card.id,
      participants: [writer.id],
      leadId: writer.id,
    })) as { id: string };
    thread = created.id;
  }
  offerComposerDraft(thread, shortenResumePrompt);
  return thread;
};
