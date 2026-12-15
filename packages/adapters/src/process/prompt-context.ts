import type { ProfileFile } from '@pitchcrew/core';

// Large notes remain available through the same scoped, paged reader as the full profile.
export const profileForPrompt = (profile: ProfileFile[]) => {
  const inline = JSON.stringify(profile);
  if (Buffer.byteLength(inline) <= 16 * 1024) return inline;
  const names = JSON.stringify(profile.map((file) => file.name));
  const index = Buffer.byteLength(names) <= 4096 ? names : `${profile.length} files`;
  return `Profile contents omitted for size. Use pitchcrew_read_profile to list files, then pass name for each relevant file and follow nextCursor with cursor until complete. Verify claims against the file contents. Profile index: ${index}`;
};
