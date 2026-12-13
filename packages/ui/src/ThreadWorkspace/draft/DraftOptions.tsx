import { Modal } from '@/components/Modal/index.tsx';
import { ParticipantFields } from '@/ChatView/components/editor/ParticipantFields.tsx';
import { Input } from '@pitchcrew/design-system/input';
import { Button } from '@pitchcrew/design-system/button';
import type { DraftModel } from './useDraft.ts';

export const DraftOptions = ({ model: m }: { model: DraftModel }) => (
  <Modal title="Thread options" onClose={() => m.setOptions(false)} className="tw-draft-options">
    <label className="field">
      Name
      <Input
        value={m.name}
        onChange={(event) => m.setName(event.target.value)}
        placeholder="Use the first message"
        maxLength={120}
      />
    </label>
    <ParticipantFields
      roles={m.roles}
      participants={m.participants}
      setParticipants={m.setParticipants}
      leadId={m.lead}
      setLeadId={m.setLead}
    />
    <Button disabled={!m.participants.length} onClick={() => m.setOptions(false)}>
      Done
    </Button>
  </Modal>
);
