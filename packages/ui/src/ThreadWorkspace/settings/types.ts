import type { Snapshot } from '@pitchcrew/core';
import type { Action } from '@/WorkspaceStore/index.ts';

export interface WorkspaceProps {
  data: Snapshot;
  action: Action;
  working: boolean;
}
