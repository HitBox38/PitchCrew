import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useRemoteHistoryPage } from '@/ChatView/hooks/useRemoteHistoryPage.ts';
import { savedHistoryPage } from '@/ChatView/remote-history.ts';
import { RunLabel } from './RunLabel.tsx';
import { HistoryDivider } from './HistoryDivider.tsx';
import { joinedToRun, withCompletedTurns } from './entries.ts';
import { localHistoryPage, useEarlierTurns } from './useEarlierTurns.ts';

const nothing = { anchor: null, older: null, items: [] };

// Read-only. Opening a preview must not change read state, fetch a browser, or take a queue slot.
export const EarlierHistory = ({ data, thread }: { data: Snapshot; thread: string }) => {
  const remote = data.messageHistory !== undefined;
  const local = useMemo(
    () => (remote ? null : localHistoryPage(data, thread, null)),
    [remote, data, thread],
  );
  const { loaded, error, reload } = useRemoteHistoryPage(
    remote,
    thread,
    null,
    data.messageHistory?.revision,
  );
  const saved = savedHistoryPage(loaded, thread);
  const page = remote ? (saved ? { ...saved, anchor: null } : null) : local;
  const total = saved?.total ?? local?.total ?? 0;
  const earlier = useEarlierTurns({ data, thread }, page ?? nothing);
  const list = useRef<HTMLOListElement>(null);
  const pinned = useRef<{ scroller: HTMLElement; item: Element; top: number } | null>(null);
  const opened = !!page;
  const scrollBox = () => list.current?.closest<HTMLElement>('.tc-earlier-list');
  // Open at the latest message, and keep the reader's row steady when earlier turns prepend.
  useLayoutEffect(() => {
    const scroller = scrollBox();
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [opened, thread]);
  useLayoutEffect(() => {
    const mark = pinned.current;
    pinned.current = null;
    if (mark?.item.isConnected)
      mark.scroller.scrollTop += mark.item.getBoundingClientRect().top - mark.top;
  }, [earlier.items]);
  const loadEarlier = () => {
    if (earlier.loading) return;
    const scroller = scrollBox();
    const item = list.current?.firstElementChild;
    pinned.current =
      scroller && item ? { scroller, item, top: item.getBoundingClientRect().top } : null;
    earlier.load();
  };
  if (error)
    return (
      <p role="alert">
        {error}{' '}
        <Button variant="ghost" size="sm" onClick={reload}>
          Retry
        </Button>
      </p>
    );
  if (!page) return <output>Opening history…</output>;
  if (!total) return <p>No messages yet.</p>;
  const items = withCompletedTurns([...earlier.items, ...page.items], data);
  const name = (id: string) =>
    id === 'user'
      ? 'You'
      : id === 'system'
        ? 'Pitchcrew'
        : (data.roles.find((role) => role.id === id)?.name ?? id);
  return (
    <>
      {earlier.older ? (
        <HistoryDivider busy={earlier.loading} error={earlier.error} onClick={loadEarlier}>
          {earlier.loading ? 'Loading earlier turns…' : 'Load earlier turns'}
        </HistoryDivider>
      ) : null}
      <ol ref={list} aria-label="Conversation preview">
        {items.map((item, index) =>
          item.kind === 'turn' ? (
            <li key={item.id} className="tc-past-turn">
              <RunLabel run={item.run} name={name(item.run.roleId)} />
            </li>
          ) : (
            <li key={item.id}>
              {!joinedToRun(items[index - 1], item) && <strong>{name(item.message.from)}</strong>}
              <p>{item.message.content}</p>
              {item.message.attachments?.map((file) => (
                <span key={file.id}>{file.name}</span>
              ))}
            </li>
          ),
        )}
      </ol>
    </>
  );
};
