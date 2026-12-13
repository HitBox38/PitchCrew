import { useMemo } from 'react';
import { create } from 'zustand';

interface Target {
  participants: string[];
  lead: string;
  name: string;
}

// Recipients must follow their unsent text, including on Back and mode switches.
const useTargets = create<{ targets: Record<string, Target> }>(() => ({ targets: {} }));
export const clearDraftTarget = (key: string) =>
  useTargets.setState((state) => {
    const targets = { ...state.targets };
    delete targets[key];
    return { targets };
  });
export const useDraftTarget = (key: string, role?: string) => {
  const initial = useMemo<Target>(
    () => ({
      participants: role ? [role] : [],
      lead: role ?? '',
      name: '',
    }),
    [role],
  );
  const target = useTargets((state) => state.targets[key] ?? initial);
  const change = (patch: Partial<Target>) =>
    useTargets.setState(({ targets }) => ({
      targets: { ...targets, [key]: { ...(targets[key] ?? initial), ...patch } },
    }));
  return {
    ...target,
    setParticipants: (participants: string[]) => change({ participants }),
    setLead: (lead: string) => change({ lead }),
    setName: (name: string) => change({ name }),
  };
};
