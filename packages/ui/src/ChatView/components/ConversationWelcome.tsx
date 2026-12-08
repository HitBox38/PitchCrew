import { ArrowRight, ChevronDown } from 'lucide-react';
import { chatPanelPresence } from '../presence.ts';
import type { ConversationWelcomeProps } from '@/ChatView/types.ts';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { Button } from '@pitchcrew/design-system/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { welcomeLine, welcomeStarters } from '../starters.ts';

type Starter = { label: string; prompt: string };

const StarterRow = ({ starter, apply }: { starter: Starter; apply: (prompt: string) => void }) => (
  <Button variant="ghost" className="chat-starter" onClick={() => apply(starter.prompt)}>
    <span>{starter.label}</span>
    <ArrowRight size={15} aria-hidden="true" />
  </Button>
);

/** Centered empty conversation: identity medallion, Fraunces heading, quick-mentions, and starters. */
export const ConversationWelcome = (props: ConversationWelcomeProps) => {
  chatPanelPresence.usePresent('welcome');
  const { applyStarter, readOnly, participants, roleId, role, attached, conversation, name } =
    props;
  const starters = readOnly ? [] : welcomeStarters(props);
  const shown = starters.slice(0, 3);
  const more = starters.slice(shown.length);
  const group = participants.length > 1;
  const heading = attached
    ? `${attached.company} · ${attached.title}`
    : group
      ? (conversation?.title ?? 'Group conversation')
      : (conversation?.title ?? role.name);
  return (
    <div className="chat-empty">
      <div className="chat-empty-medallion" data-group={group ? '' : undefined} aria-hidden="true">
        {group ? (
          participants.slice(0, 4).map((id) => <RoleAvatar key={id} agentRole={id} size="normal" />)
        ) : (
          <RoleAvatar agentRole={roleId} size="large" />
        )}
      </div>
      <h2 className="chat-empty-heading">{heading}</h2>
      <p className="chat-empty-purpose">{welcomeLine(props)}</p>
      {group && !readOnly ? (
        <fieldset className="chat-empty-mentions" aria-label="Address an agent">
          {participants.map((id) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              className="chat-empty-mention"
              onClick={() => props.insertMention({ id, name: name(id) })}
            >
              <RoleAvatar agentRole={id} size="small" />
              <span>@{name(id)}</span>
            </Button>
          ))}
        </fieldset>
      ) : null}
      {shown.length ? (
        <fieldset className="chat-starters" aria-label="Conversation starters">
          {shown.map((starter) => (
            <StarterRow key={starter.label} starter={starter} apply={applyStarter} />
          ))}
          {more.length ? (
            <Collapsible className="chat-starters-more">
              <CollapsibleTrigger
                render={<Button variant="ghost" size="sm" className="chat-starters-toggle" />}
              >
                {more.length} more {more.length === 1 ? 'starter' : 'starters'}
                <ChevronDown size={14} aria-hidden="true" />
              </CollapsibleTrigger>
              <CollapsibleContent className="chat-starters">
                {more.map((starter) => (
                  <StarterRow key={starter.label} starter={starter} apply={applyStarter} />
                ))}
              </CollapsibleContent>
            </Collapsible>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
};
