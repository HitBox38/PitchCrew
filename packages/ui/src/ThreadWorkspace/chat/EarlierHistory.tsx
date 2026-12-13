import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { transcriptItems } from '@/ChatTurn/helpers.ts';
import { HistoryNavigation } from '@/ChatView/components/HistoryNavigation.tsx';
import { useHistoryWindow } from '@/ChatView/hooks/useHistoryWindow.ts';
import { useRemoteHistoryPage } from '@/ChatView/hooks/useRemoteHistoryPage.ts';
import { savedHistoryPage } from '@/ChatView/remote-history.ts';
import { HISTORY_PAGE_SIZE } from '@/ChatView/history.ts';
import { RunLabel } from './RunLabel.tsx';
import { joinedToRun, withCompletedTurns } from './entries.ts';

// Read-only. Opening a preview must not change read state, fetch a browser, or take a queue slot.
export const EarlierHistory = ({ data, thread }: { data: Snapshot; thread: string }) => {
  const remote = data.messageHistory !== undefined;
  const { messages, runs, tasks, chatRequests: requests } = data;
  const localItems = useMemo(
    () =>
      remote
        ? []
        : transcriptItems(
            messages.filter((message) => message.threadId === thread),
            runs,
            thread,
            { requests, tasks },
          ),
    [remote, messages, runs, thread, requests, tasks],
  );
  const local = useHistoryWindow(localItems);
  const { loaded, anchor, navigate, error, reload } = useRemoteHistoryPage(
    remote,
    thread,
    null,
    data.messageHistory?.revision,
  );
  const saved = savedHistoryPage(loaded, thread);
  const page = !remote
    ? local
    : saved
      ? {
          ...saved,
          navigate,
          anchor: loaded?.anchor ?? null,
          latest: !loaded?.anchor,
          pending: !error && loaded?.anchor !== anchor,
        }
      : null;
  const total = saved?.total ?? localItems.length;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [page?.anchor, thread]);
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
  const items = withCompletedTurns(page.items, data);
  const name = (id: string) =>
    id === 'user'
      ? 'You'
      : id === 'system'
        ? 'Pitchcrew'
        : (data.roles.find((role) => role.id === id)?.name ?? id);
  return (
    <>
      {total > HISTORY_PAGE_SIZE ? <HistoryNavigation page={page} total={total} /> : null}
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
