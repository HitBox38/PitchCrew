import type { ExternalMcpInfo } from '@pitchcrew/core';

export const externalMcpScope = (info: ExternalMcpInfo | null): string => {
  if (!info) return 'This workspace';
  if (!info.enabled) return 'This workspace · Off';
  return info.write ? 'This workspace · Job changes + crew' : 'This workspace · Read-only';
};
