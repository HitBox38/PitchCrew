import { isRetiredRuntime, retiredRuntimeMessage } from '@pitchcrew/core/states';
import { Button } from '@pitchcrew/design-system/button';
import { runtimeLabel } from '@/lib/labels.ts';
import { leadIsUnavailable } from '@/ChatView/presentation.ts';
import type { ChatViewModel } from '@/ChatView/types.ts';
import { useThreadFrame } from '../context.ts';

export const RuntimeHelp = ({ chat }: { chat: ChatViewModel }) => {
  const { section } = useThreadFrame();
  const { data, conversation, participants, role, available } = chat;
  const lead = data.roles.find((agent) => agent.id === conversation?.leadId);
  if (participants.length > 1) {
    if (available && !leadIsUnavailable(data, conversation, lead)) return null;
    return (
      <div className="tc-runtime-help">
        <span>
          {available ? `${lead?.name} is unavailable to lead.` : 'No agents are available.'}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={!!section}
          onClick={() => chat.setDialog('manage')}
        >
          {section
            ? 'Close job tools to manage agents'
            : available
              ? 'Choose new lead'
              : 'Manage agents'}
        </Button>
      </div>
    );
  }
  if (available) return null;
  const disabled = !role.enabled || !!role.retiredAt;
  return (
    <div className="tc-runtime-help">
      <span>
        {role.retiredAt
          ? `${role.name} is retired.`
          : !role.enabled
            ? `${role.name} is paused.`
            : isRetiredRuntime(role.runtime)
              ? retiredRuntimeMessage(role.runtime)
              : `${runtimeLabel(role.runtime)} is unavailable.`}
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => (disabled ? chat.onConfigure(role.id) : chat.setDialog('runtime'))}
      >
        {disabled ? 'Agent settings' : 'Choose runtime'}
      </Button>
    </div>
  );
};
