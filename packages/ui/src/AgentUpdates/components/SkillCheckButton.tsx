import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { RefreshCw } from 'lucide-react';

export const SkillCheckButton = () => {
  const check = useWorkspaceStore((state) => state.checkSkills);
  const busy = useWorkspaceStore(
    (state) => state.checkingSkills || state.data?.skillUpdates?.checking,
  );
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}>
      <RefreshCw
        size={14}
        aria-hidden="true"
        className={busy ? 'animate-spin motion-reduce:animate-none' : ''}
      />
      {busy ? 'Checking skills…' : 'Check now'}
    </Button>
  );
};
