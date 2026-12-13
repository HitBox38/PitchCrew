import { Plus, Globe } from 'lucide-react';
import { browserModeActsAlone, browserModeShortLabels } from '@pitchcrew/core/browser-modes';
import { chatAttachmentAccept } from '@pitchcrew/core/chat-attachments';
import { Button } from '@pitchcrew/design-system/button';
import { ConversationSelect } from '@/ChatView/components/ConversationSelect.tsx';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import type { DraftModel } from './useDraft.ts';
import { runtimeLabel } from '@/lib/labels.ts';
import { savedBrowserMode } from '@/lib/browser-modes.ts';

export const DraftToolbar = ({ model: m }: { model: DraftModel }) => {
  const { file } = m;
  const mode = savedBrowserMode(m.role);
  return (
    <>
      <input
        type="file"
        hidden
        multiple
        ref={file}
        accept={chatAttachmentAccept}
        onChange={(event) => {
          m.addFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="chat-add-context"
        aria-label="Attach files"
        disabled={m.pending}
        onClick={m.attach}
      >
        <Plus size={16} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="chat-composer-recipient"
        size="sm"
        aria-label="Thread options"
        title="Name and participants"
        onClick={() => m.setOptions(true)}
        disabled={m.pending}
      >
        {m.role && (
          <span className="chat-composer-recipient-avatars" aria-hidden="true">
            <RoleAvatar agentRole={m.role.id} size="small" />
          </span>
        )}
        <span className="chat-composer-recipient-name">
          {m.role?.name ?? 'Choose agent'}
          {m.participants.length > 1 ? ' +' + (m.participants.length - 1) : ''}
        </span>
      </Button>
      {m.role?.capabilities?.computerUse && (
        <span className="chat-composer-options">
          <Button
            type="button"
            className="chat-composer-mode"
            variant="ghost"
            size="sm"
            title="Agent browser permissions"
            aria-label={'Browser permissions, ' + browserModeShortLabels[mode]}
            data-acts-alone={browserModeActsAlone(mode) || undefined}
            onClick={() => m.app.setRoleId(m.lead)}
            disabled={m.pending}
          >
            <Globe size={14} />
            <span>{browserModeShortLabels[mode]}</span>
          </Button>
        </span>
      )}
    </>
  );
};
export const DraftRuntime = ({ model: m }: { model: DraftModel }) => (
  <ConversationSelect
    label="Lead agent"
    className="chat-composer-runtime"
    value={m.lead}
    disabled={m.pending}
    items={m.roles.map((r) => ({
      value: r.id,
      label: r.name + ' · ' + (r.model || runtimeLabel(r.runtime)),
    }))}
    displayValue={m.role ? m.role.model || runtimeLabel(m.role.runtime) : 'Choose agent'}
    onChange={(id) => {
      m.setLead(id);
      m.setParticipants(m.participants.length > 1 ? [...new Set([...m.participants, id])] : [id]);
    }}
  />
);
