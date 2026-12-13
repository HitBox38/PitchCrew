import { activityContext } from '@/ActivityPage/history.ts';
import { activitySentence } from '@/ActivityPage/labels.ts';
import type { BoardEvent, Snapshot } from '@pitchcrew/core';

// A run can predate its job link. Resolve it from the owning conversation if necessary.
export const activityLookup = (data: Snapshot) => {
  const names = new Map(data.roles.map(({ id, name }) => [id, name]));
  const titles = new Map(data.conversations?.map(({ id, title }) => [id, title]));
  const cards = new Map(data.cards.map((card) => [card.id, card.company]));
  const jobs = new Map(data.conversations?.map((thread) => [thread.id, thread.cardId]));
  const company = (event: BoardEvent) => {
    if (event.kind !== 'run') return '';
    const run = event.data as { cardId?: string | null; threadId?: string };
    const cardId = run.cardId ?? (run.threadId && jobs.get(run.threadId));
    return (cardId && cards.get(cardId)) || '';
  };
  const context = (event: BoardEvent) => {
    const result = activityContext(event, data);
    const employer = company(event);
    return result?.type === 'chat' && employer
      ? { ...result, label: employer + ' · ' + result.label }
      : result;
  };
  const search = (event: BoardEvent) =>
    [
      activitySentence(
        event,
        (id) => names.get(id),
        (id) => titles.get(id),
      ),
      company(event),
    ].join(' ');
  return { context, search };
};
