import { Suspense, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { WorkspaceHeaderPrimary } from '@/App/components/WorkspaceHeaderSlots.tsx';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

const AgentCreation = retryableLazy(() => import('@/AgentCreation/index.tsx'), 'AgentCreation');

export const NewAgent = ({ data, working }: { data: Snapshot; working: boolean }) => {
  const [open, setOpen] = useState(false);
  const reload = useWorkspaceStore((state) => state.reload);
  const setToast = useWorkspaceStore((state) => state.setToast);
  const full = data.roles.length >= 50;
  return (
    <>
      <WorkspaceHeaderPrimary>
        <Button size="sm" disabled={working || full} onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" /> New agent
        </Button>
      </WorkspaceHeaderPrimary>
      {full ? <p>All 50 agent IDs are in use, including retired agents.</p> : null}
      {open ? (
        <Suspense fallback={null}>
          <AgentCreation
            data={data}
            working={working}
            onClose={() => setOpen(false)}
            onCreated={(role) => {
              setToast(role.name + ' created', 'success');
              void reload().catch(() => {});
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
};
