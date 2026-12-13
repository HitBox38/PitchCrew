import type { Conversation, RoleId } from '@pitchcrew/core';

/** An entry point resumes a live standalone chat. An exact /chat/$thread link bypasses this. */
export const chatDestination = (conversations: readonly Conversation[] = [], agent?: RoleId) => {
  let latest: Conversation | undefined;
  for (const chat of conversations) {
    if (chat.deletedAt || chat.archived || chat.cardId) continue;
    if (chat.kind !== 'direct' && chat.kind !== 'group') continue;
    if (
      agent &&
      (chat.kind !== 'direct' || chat.participants.length !== 1 || chat.participants[0] !== agent)
    )
      continue;
    if (!latest || chat.updatedAt > latest.updatedAt) latest = chat;
  }
  if (latest) return { to: '/chat/$thread', params: { thread: latest.id } } as const;
  return { to: '/', search: { draft: true, agent } } as const;
};
