import { api } from '@/api.ts';

export type TaskContents = Partial<Record<string, string>>;

export const loadTaskContents = (ids: string, signal: AbortSignal) =>
  api<TaskContents>(`/tasks/content?${new URLSearchParams({ ids })}`, 'GET', undefined, signal);
