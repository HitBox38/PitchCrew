import { Suspense } from 'react';
import { useRootFlag } from '@/lib/use-root-flag.ts';
import type { ReadyWorkspaceProps } from '@/App/types.ts';
import { ThreadContext } from './context.ts';
import { useThreads } from './useThreads.ts';
import { ThreadSidebar } from './sidebar/index.tsx';
import { ThreadMain } from './ThreadMain.tsx';
import { ThreadDialogs } from './ThreadDialogs.tsx';
import { useThreadKeys } from './useThreadKeys.ts';
import './shell.css';

export const ThreadWorkspace = (props: ReadyWorkspaceProps) => {
  useRootFlag('thread-workspace', true);
  const frame = useThreads(props);
  useThreadKeys(frame);
  return (
    <ThreadContext value={frame}>
      <ThreadSidebar />
      <ThreadMain />
      <Suspense fallback={null}>
        <ThreadDialogs />
      </Suspense>
    </ThreadContext>
  );
};
