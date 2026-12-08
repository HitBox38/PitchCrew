import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

/** Copies text and confirms with a toast; shows the text instead when the clipboard is blocked. */
export const copyText = async (text: string, copied: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    useWorkspaceStore.getState().setToast(text);
    return false;
  }
  useWorkspaceStore.getState().setToast(copied);
  return true;
};
