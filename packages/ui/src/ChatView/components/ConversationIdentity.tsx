import type { ConversationHeadingProps } from '../types.ts';
import { Button } from '@pitchcrew/design-system/button';
import { conversationSubtitle, leadIsUnavailable } from '../presentation.ts';
import { ChatParticipants } from '@/ClayInterface/components/ChatParticipants.tsx';
import { ClayJobTitle } from './ClayJobTitle.tsx';

export const ConversationIdentity = (props: ConversationHeadingProps) => {
  const { conversation, participants, role, data, setDialog, readOnly, insertMention } = props;
  const lead = data.roles.find((agent) => agent.id === conversation?.leadId);
  const leadUnavailable = leadIsUnavailable(data, conversation, lead);
  // A lone agent with an uninstalled runtime needs a runtime, not a different lead.
  const pickRuntime =
    participants.length === 1 && !!lead && lead.enabled && !lead.retiredAt && !!leadUnavailable;
  const job = props.attached;
  const title = conversation?.title ?? role.name;
  return (
    <div className="chat-heading-identity" data-job={job ? '' : undefined}>
      <div className="chat-heading-copy">
        {job ? <ClayJobTitle card={job} /> : <h1 title={title}>{title}</h1>}
        <span className="sr-only">
          {job ? `${title} · ` : ''}
          {conversationSubtitle(props, lead)}
          {props.questions.length && participants.length > 1 ? ' · Waiting for you' : ''}
        </span>
      </div>
      <ChatParticipants
        participants={participants}
        running={props.running}
        questions={props.questions}
        data={data}
        leadId={conversation?.leadId}
        readOnly={readOnly}
        onSelectParticipant={(agent) => {
          if (participants.length > 1) insertMention(agent);
          else setDialog(pickRuntime ? 'runtime' : 'manage');
        }}
        onManage={() => setDialog('manage')}
      />
      {readOnly ? <span className="chat-readonly-tag">Read-only</span> : null}
      {leadUnavailable ? (
        <Button
          variant="outline"
          size="xs"
          className="chat-lead-action"
          onClick={() => setDialog(pickRuntime ? 'runtime' : 'manage')}
        >
          {pickRuntime ? 'Choose runtime' : 'Choose new lead'}
        </Button>
      ) : null}
    </div>
  );
};
