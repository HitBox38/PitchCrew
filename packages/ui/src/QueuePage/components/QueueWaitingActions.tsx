import type { ReactNode } from 'react';
import { Button } from '@pitchcrew/design-system/button';

export const QueueWaitingActions = ({
  canResume,
  working,
  open,
  resume,
  pause,
}: {
  canResume: boolean;
  working: boolean;
  open: () => void;
  resume: () => void;
  pause: ReactNode;
}) => (
  <div className="queue-row-actions" data-actions={canResume ? 'multi' : undefined}>
    <Button variant="outline" size="sm" onClick={open}>
      Answer
    </Button>
    {canResume ? (
      <Button variant="ghost" size="sm" disabled={working} onClick={resume}>
        Resume
      </Button>
    ) : null}
    {pause}
  </div>
);
