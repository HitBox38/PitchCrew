import { acknowledgeStorageNotice, loadStorageNotice } from '@/App/api.ts';
import { workspaceToasts } from '@/Notifications/toasts.ts';
import { useEffect } from 'react';

/** Shows a waiting migration notice as a toast, then acknowledges it so it never repeats. */
export const showStorageNotice = async (active: () => boolean = () => true) => {
  const response = await loadStorageNotice();
  if (!active() || !response?.notice) return;
  workspaceToasts.add({ title: response.notice.message, type: 'info', timeout: 15000 });
  await acknowledgeStorageNotice();
};

/** Reads the board migration's notice once per app load. */
export const useStorageNotice = () => {
  useEffect(() => {
    let active = true;
    void showStorageNotice(() => active).catch(() => {});
    return () => {
      active = false;
    };
  }, []);
};
