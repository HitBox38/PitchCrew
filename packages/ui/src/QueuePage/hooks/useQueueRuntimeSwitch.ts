import { useState } from 'react';
import type { Conversation, RuntimeId, Snapshot } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

export const useQueueRuntimeSwitch = (thread: Conversation, roleId: string, data: Snapshot) => {
  const action = useWorkspaceStore((state) => state.action);
  const working = useWorkspaceStore((state) => state.working);
  const choices = data.runtimes.filter((runtime) => runtime.available && !runtime.usageLimit);
  const [open, setOpen] = useState(false);
  const [runtime, setRuntime] = useState<RuntimeId | null>(choices[0]?.id ?? null);
  const [error, setError] = useState('');
  const canSave = choices.some((choice) => choice.id === runtime);
  const save = async () => {
    if (!canSave) return;
    try {
      await action(`/conversations/${thread.id}`, 'PUT', {
        configurations: {
          [roleId]: { ...thread.configurations[roleId], runtime, model: '', reasoning: null },
        },
      });
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not switch runtime.');
    }
  };
  return { open, setOpen, runtime, setRuntime, error, choices, working, canSave, save };
};
