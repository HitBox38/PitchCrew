import { createContext, useContext } from 'react';
import type { useThreads } from './useThreads.ts';

export const ThreadContext = createContext<ReturnType<typeof useThreads> | null>(null);
export const useThreadFrame = () => {
  const frame = useContext(ThreadContext);
  if (!frame) throw new Error('A thread workspace is required.');
  return frame;
};
