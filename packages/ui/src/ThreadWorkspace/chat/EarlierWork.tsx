import { useState } from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { buttonVariants } from '@pitchcrew/design-system/button';
import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useThreadFrame } from '../context.ts';
import { writable } from '../threads.ts';
import { EarlierHistory } from './EarlierHistory.tsx';
import './earlier.css';

export const EarlierWork = () => {
  const { current, chat, card, app } = useThreadFrame();
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!card || !current) return null;
  const others = current.conversations.filter(
    (item) =>
      (item.archived || !writable(item)) &&
      !item.deletedAt &&
      item.cardId === card.id &&
      item.id !== chat?.id,
  );
  if (!others.length) return null;
  const single = others.length === 1 ? others[0] : undefined;
  const original = (id: string) => (
    <Link
      className={buttonVariants({ variant: 'ghost', size: 'sm' })}
      to="/chat/$thread"
      params={{ thread: id }}
    >
      Open original <ArrowRight size={14} />
    </Link>
  );
  return (
    <Collapsible
      className="tc-earlier"
      onOpenChange={(open) => {
        setExpanded(open && single ? single.id : null);
      }}
    >
      <CollapsibleTrigger className="tc-earlier-trigger" aria-label="Earlier conversations">
        <ChevronRight size={14} />
        {single ? (
          <>
            <span>Earlier conversation</span> <span className="tc-chat-name">{single.title}</span>
          </>
        ) : (
          <>
            Earlier conversations <span>{others.length}</span>
          </>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="tc-earlier-list">
        {single ? (
          <>
            <div className="tc-sibling">
              <div className="tc-sibling-actions">{original(single.id)}</div>
              {expanded === single.id && <EarlierHistory data={app.data} thread={single.id} />}
            </div>
          </>
        ) : (
          others.map((item) => {
            const show = expanded === item.id;
            const readOnly = !writable(item);
            return (
              <Collapsible
                key={item.id}
                open={show}
                onOpenChange={(open) => setExpanded(open ? item.id : null)}
              >
                <CollapsibleTrigger
                  className="tc-earlier-trigger"
                  aria-label={`Preview ${item.title}`}
                >
                  <ChevronRight size={13} />
                  <span className="tc-chat-name" title={item.title}>
                    {item.title}
                  </span>
                  {item.archived ? <span>Archived</span> : null}
                  {readOnly ? <span>Read only</span> : null}
                </CollapsibleTrigger>
                <CollapsibleContent className="tc-sibling">
                  <div className="tc-sibling-actions">{original(item.id)}</div>
                  {show ? <EarlierHistory data={app.data} thread={item.id} /> : null}
                </CollapsibleContent>
              </Collapsible>
            );
          })
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};
