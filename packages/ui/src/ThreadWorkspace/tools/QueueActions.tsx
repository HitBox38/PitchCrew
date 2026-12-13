import type { ReactNode } from 'react';
import type { Snapshot } from '@pitchcrew/core';
import { WorkspaceHeaderPrimary } from '@/App/components/WorkspaceHeaderSlots.tsx';
import { AddQueueAction } from '@/QueuePage/components/AddQueueAction.tsx';
import { QueueActionScope } from '@/QueuePage/components/QueueActionScope.tsx';
export const QueueActions = ({ data, children }: { data: Snapshot; children: ReactNode }) => (
  <QueueActionScope data={data}>
    <WorkspaceHeaderPrimary>
      <AddQueueAction data={data} label="Queue job action" />
    </WorkspaceHeaderPrimary>
    {children}
  </QueueActionScope>
);
