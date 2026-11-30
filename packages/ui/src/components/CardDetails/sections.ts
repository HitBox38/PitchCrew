import { retryableLazy } from '@/lib/retryable-lazy.ts';

export const JobApplication = retryableLazy(
  () => import('./components/JobApplication.tsx'),
  'JobApplication',
);
export const JobActivity = retryableLazy(
  () => import('./components/JobActivity.tsx'),
  'JobActivity',
);
