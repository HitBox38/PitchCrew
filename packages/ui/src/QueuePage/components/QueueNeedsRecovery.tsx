import type { AgentTask, ChatRequest } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useQueueRequest } from '../hooks/useQueueRequest.ts';

/** Direct Retry and Skip and continue verbs on a failed or interrupted Needs you card. */
const FailedRequestButtons = ({ request, queueId }: { request: ChatRequest; queueId: string }) => {
  const model = useQueueRequest(request, queueId, {});
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={model.working}
        onClick={() => model.command('resume')}
      >
        Retry
      </Button>
      <Button variant="ghost" size="sm" disabled={model.working} onClick={() => void model.skip()}>
        Skip and continue
      </Button>
    </>
  );
};

export const QueueNeedsRecovery = ({
  queueId,
  request,
  task,
}: {
  queueId: string;
  request?: ChatRequest;
  task?: AgentTask;
}) => {
  const action = useWorkspaceStore((state) => state.action);
  const working = useWorkspaceStore((state) => state.working);
  if (request) return <FailedRequestButtons request={request} queueId={queueId} />;
  if (task) {
    const send = (kind: 'retry-follow-up' | 'skip-follow-up') =>
      void action(`/queue/${encodeURIComponent(queueId)}`, 'PUT', {
        action: kind,
        taskId: task.id,
      }).catch(() => {});
    return (
      <>
        <Button
          variant="outline"
          size="sm"
          disabled={working}
          onClick={() => send('retry-follow-up')}
        >
          Retry follow-up
        </Button>
        <Button variant="ghost" size="sm" disabled={working} onClick={() => send('skip-follow-up')}>
          Skip and continue
        </Button>
      </>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={working}
      onClick={() =>
        void action(`/queue/${encodeURIComponent(queueId)}`, 'PUT', { action: 'resume' }).catch(
          () => {},
        )
      }
    >
      Resume queue
    </Button>
  );
};
