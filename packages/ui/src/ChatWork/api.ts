import { api } from '@/api.ts';

export const loadTaskContents = (ids: string, signal: AbortSignal) =>
  api<Record<string, string>>(
    `/tasks/content?${new URLSearchParams({ ids })}`,
    'GET',
    undefined,
    signal,
  );
