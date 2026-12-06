import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { headPreview } from '../helpers.ts';

/** Compact inline preview of what runs first in a waiting, held or paused queue. */
export const QueueHeadSummary = ({ queue, data }: { queue: WorkQueueView; data: Snapshot }) => {
  const preview = headPreview(queue, data);
  if (!preview) return null;
  const text = preview.chain ?? preview.label;
  return (
    <div className="queue-head-summary">
      {preview.roleId ? <RoleAvatar agentRole={preview.roleId} size="small" /> : null}
      {preview.agent ? <span className="queue-head-agent">{preview.agent}</span> : null}
      <span className="queue-head-action" title={text}>
        {text}
      </span>
      {preview.remaining > 0 ? (
        <span className="queue-head-more">+{preview.remaining} more</span>
      ) : null}
    </div>
  );
};
