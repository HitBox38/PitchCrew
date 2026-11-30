import { api } from '@/api.ts';
import type { ViewerFile } from './types.ts';

export const loadViewerContent = (path: string, signal: AbortSignal) =>
  api<Pick<ViewerFile, 'bytes' | 'text'>>(path, 'GET', undefined, signal);
