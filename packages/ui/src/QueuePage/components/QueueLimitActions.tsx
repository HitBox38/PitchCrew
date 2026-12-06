import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { runtimeLabels } from '@/lib/labels.ts';
import { QueueChatRuntime } from './QueueChatRuntime.tsx';

/** Retry now (clears runtime hold across queues) and Switch runtime for limit-paused queues. */
export const QueueLimitActions = ({
  hold,
  data,
  working,
}: {
  hold: NonNullable<WorkQueueView['runtimeHold']>;
  data: Snapshot;
  working: boolean;
}) => {
  const setRoleId = useWorkspaceStore((state) => state.setRoleId);
  const act = useWorkspaceStore((state) => state.act);
  const override = hold.conversationOverrideId
    ? data.conversations?.find((thread) => thread.id === hold.conversationOverrideId)
    : undefined;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={working}
        title={`Clear the ${runtimeLabels[hold.runtime]} hold across all queues`}
        onClick={() =>
          act(`/runtimes/${hold.runtime}/limit/clear`, 'POST', {}, 'Runtime limit cleared')
        }
      >
        Retry now
      </Button>
      {override ? (
        <QueueChatRuntime
          key={`${override.id}:${hold.roleId}`}
          thread={override}
          roleId={hold.roleId}
          data={data}
        />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setRoleId(hold.roleId)}>
          Switch runtime
        </Button>
      )}
    </>
  );
};
