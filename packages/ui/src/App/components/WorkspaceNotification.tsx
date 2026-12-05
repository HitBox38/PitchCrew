import { useStorageNotice } from '@/App/hooks/useStorageNotice.ts';
import type { WorkspaceNotificationProps } from '@/App/types.ts';
import { workspaceToasts } from '@/Notifications/toasts.ts';
import { useEffect } from 'react';

export const WorkspaceNotification = ({
  toast,
  toastType,
  setToast,
}: WorkspaceNotificationProps) => {
  useStorageNotice();
  useEffect(() => {
    if (!toast) return;
    workspaceToasts.add({
      title: toast,
      type: toastType,
      timeout: toastType === 'error' ? 10000 : 5000,
    });
    setToast('');
  }, [toast, toastType, setToast]);
  return null;
};
