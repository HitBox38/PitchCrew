import { Navigate } from '@tanstack/react-router';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { chatDestination } from '@/lib/chat-destination.ts';

// A cold /chat visit can match before the first snapshot. The outlet mounts when it arrives.
export const ChatIndex = () => {
  const data = useWorkspaceStore((state) => state.data);
  return data ? <Navigate {...chatDestination(data.conversations)} replace /> : null;
};
