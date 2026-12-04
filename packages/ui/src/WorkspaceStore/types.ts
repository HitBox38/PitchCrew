import type { PendingJobAction } from './job-actions.ts';
import type { RoleId, Snapshot } from '@pitchcrew/core';
import type { StoreApi } from 'zustand';
import type { AppUpdateState } from './updates.ts';
import type { SkillUpdateActions } from './skill-updates.ts';
import type { ProfileSourcesActions } from './profile-sources.ts';

export type Action = (
  path: string,
  method?: string,
  body?: unknown,
  success?: string | ((result: unknown) => string),
  /** `control` names the control that sent a job action, for one that shows only its own press. */
  options?: { errorToast?: boolean; control?: string },
) => Promise<unknown>;
export interface WorkspaceState extends AppUpdateState, SkillUpdateActions, ProfileSourcesActions {
  data: Snapshot | null;
  error: string;
  toast: string;
  toastType: 'success' | 'error' | 'info';
  working: boolean;
  pendingJobActions: Record<string, PendingJobAction[]>;
  add: boolean;
  creatingConversation: boolean;
  selectedId: string | null;
  selectedJobSection: 'job' | 'application' | 'activity';
  roleId: RoleId | null;
  recentIds: string[];
  query: string;
  showClosed: boolean;
  reload: () => Promise<void>;
  startSync: () => () => void;
  action: Action;
  act: (path: string, method?: string, body?: unknown, success?: string) => void;
  setToast: (toast: string, type?: WorkspaceState['toastType']) => void;
  setAdd: (add: boolean) => void;
  setCreatingConversation: (open: boolean) => void;
  setSelectedId: (selectedId: string | null) => void;
  setRoleId: (roleId: RoleId | null) => void;
  setQuery: (query: string) => void;
  setShowClosed: (showClosed: boolean) => void;
  openCard: (id: string, section?: 'job' | 'application' | 'activity') => void;
  closePanels: () => void;
}
export type WorkspaceSet = StoreApi<WorkspaceState>['setState'];
export type WorkspaceGet = StoreApi<WorkspaceState>['getState'];
