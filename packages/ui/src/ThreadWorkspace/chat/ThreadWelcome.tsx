import type { ChatViewModel } from '@/ChatView/types.ts';
import { welcomeLine, welcomeStarters } from '@/ChatView/starters.ts';
import { Button } from '@pitchcrew/design-system/button';
import { MessageSquare, ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';

export const ThreadWelcome = ({ chat }: { chat: ChatViewModel }) => {
  const [all, setAll] = useState(false);
  const starters = welcomeStarters(chat);
  if (chat.readOnly) return <p className="tc-welcome">{welcomeLine(chat)}</p>;
  return (
    <section className="tc-welcome" aria-label="Start a conversation">
      <h2>{chat.attached ? `Ask about ${chat.attached.company}` : welcomeLine(chat)}</h2>
      {chat.participants.length > 1 ? (
        <div className="tc-mentions" aria-label="Mention an agent">
          {chat.participants.map((id) => (
            <Button
              key={id}
              size="xs"
              variant="ghost"
              onClick={() => chat.insertMention({ id, name: chat.name(id) })}
            >
              @{chat.name(id)}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="tc-starters">
        {starters.slice(0, all ? undefined : 3).map(({ label, prompt }) => (
          <Button
            key={label}
            variant="ghost"
            size="sm"
            title={prompt}
            disabled={!chat.available}
            onClick={() => chat.applyStarter(prompt)}
          >
            <MessageSquare size={14} />
            {label}
          </Button>
        ))}
        {starters.length > 3 ? (
          <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? <ChevronUp /> : <ChevronDown />}
            {all ? 'Fewer ideas' : 'More ideas'}
          </Button>
        ) : null}
      </div>
    </section>
  );
};
