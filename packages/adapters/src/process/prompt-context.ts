import type { Card, ProfileFile } from '@pitchcrew/core';

const maxInlineBytes = 16 * 1024;

export const cardForPrompt = (card: Card | null) => {
  if (!card) return 'null';
  const inline = JSON.stringify(card);
  if (Buffer.byteLength(inline) <= maxInlineBytes) return inline;
  const { id, company, title, state } = card;
  const summary = { id, company, title, state };
  const omittedFields = Object.entries(card)
    .filter(([key, value]) => value !== undefined && !Object.hasOwn(summary, key))
    .map(([key]) => key);
  return `${JSON.stringify({ ...summary, omittedFields })}\nLarge card. Read relevant omitted fields with pitchcrew_get_card using field and follow nextCursor with cursor for long values.`;
};

// Large notes remain available through the same scoped, paged reader as the full profile.
export const profileForPrompt = (profile: ProfileFile[]) => {
  const inline = JSON.stringify(profile);
  if (Buffer.byteLength(inline) <= maxInlineBytes) return inline;
  const names = JSON.stringify(profile.map((file) => file.name));
  const index = Buffer.byteLength(names) <= 4096 ? names : `${profile.length} files`;
  return `Profile contents omitted for size. Use pitchcrew_read_profile to list files, then pass name for each relevant file and follow nextCursor with cursor until complete. Verify claims against the file contents. Profile index: ${index}`;
};
