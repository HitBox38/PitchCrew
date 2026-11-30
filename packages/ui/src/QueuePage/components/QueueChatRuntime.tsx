import type { Conversation, Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@pitchcrew/design-system/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@pitchcrew/design-system/select';
import { runtimeLabels } from '@/lib/labels.ts';
import { useQueueRuntimeSwitch } from '../hooks/useQueueRuntimeSwitch.ts';

export const QueueChatRuntime = ({
  thread,
  roleId,
  data,
}: {
  thread: Conversation;
  roleId: string;
  data: Snapshot;
}) => {
  const state = useQueueRuntimeSwitch(thread, roleId, data);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => state.setOpen(true)}>
        Switch runtime
      </Button>
      <Dialog open={state.open} onOpenChange={state.setOpen}>
        <DialogContent className="modal">
          <DialogTitle>Switch conversation runtime</DialogTitle>
          <DialogDescription>
            This conversation overrides the agent default. Choose a runtime for its queued work.
          </DialogDescription>
          <Select
            value={state.runtime}
            disabled={state.working}
            onValueChange={state.setRuntime}
            items={state.choices.map((runtime) => ({
              value: runtime.id,
              label: runtimeLabels[runtime.id],
            }))}
          >
            <SelectTrigger aria-label="Conversation runtime">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {state.choices.map((runtime) => (
                <SelectItem key={runtime.id} value={runtime.id}>
                  {runtimeLabels[runtime.id]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!state.choices.length ? <p>Set up another runtime in Settings to switch.</p> : null}
          {state.error ? <p role="alert">{state.error}</p> : null}
          <Button disabled={state.working || !state.canSave} onClick={() => void state.save()}>
            Save runtime
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
};
