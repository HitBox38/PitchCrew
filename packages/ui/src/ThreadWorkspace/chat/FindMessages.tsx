import type { TranscriptItem } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { Input } from '@pitchcrew/design-system/input';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { matchingMessages } from './entries.ts';
import type { useMessageFinder } from './useMessageFinder.ts';

export const FindMessages = ({
  items,
  paged,
  input,
  close,
}: ReturnType<typeof useMessageFinder> & { items: TranscriptItem[]; paged: boolean }) => {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const matches = matchingMessages(items, query);
  const index = Math.min(cursor, matches.length - 1);
  const id = matches[index];
  const move = (step: number) => {
    if (matches.length) setCursor((index + step + matches.length) % matches.length);
  };
  useEffect(() => {
    if (!id) return;
    const match = input.current
      ?.closest('.tc-lane')
      ?.querySelector<HTMLElement>(`[data-chat-message-id="${CSS.escape(id)}"]`);
    if (!match) return;
    match.setAttribute('data-tc-match', '');
    match.scrollIntoView({ block: 'center' });
    return () => match.removeAttribute('data-tc-match');
  }, [id, input]);
  const label = paged ? 'Find in loaded messages' : 'Find in messages';
  return (
    <search aria-label={label} className="tc-find">
      <Input
        ref={input}
        value={query}
        aria-label={label}
        placeholder={label}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <output>{query.trim() ? `${index + 1} of ${matches.length}` : null}</output>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous match"
        disabled={!id}
        onClick={() => move(-1)}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next match"
        disabled={!id}
        onClick={() => move(1)}
      >
        <ChevronDown />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Close find" onClick={close}>
        <X />
      </Button>
    </search>
  );
};
