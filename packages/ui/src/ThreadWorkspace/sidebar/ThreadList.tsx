import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useThreadFrame } from '../context.ts';
import { shelfNames } from '../threads.ts';
import { ThreadShelf } from './ThreadShelf.tsx';
import { ThreadSearch } from './Search.tsx';
import { ListStatus } from './ListStatus.tsx';
import { Results } from './Results.tsx';
import { listKeys } from './keys.ts';
import { listScroll, type Narrowing } from './state.ts';
import { useListRows } from './useListRows.ts';

export const ThreadList = () => {
  const { current, chat } = useThreadFrame();
  const [narrowing, narrow] = useState<Narrowing>();
  const [query, setQuery] = useState('');
  const list = useListRows(query, narrowing);
  const needle = query.trim();
  const clear = useCallback(() => {
    setQuery('');
    narrow(undefined);
  }, []);
  const afterOpen = useCallback(() => setQuery(''), []);
  const nav = useRef<HTMLElement>(null);
  // Settings and Manage jobs replace the list. Coming back lands where the user left it.
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    element.scrollTop = listScroll.top;
    const keys = (event: KeyboardEvent) => listKeys(event, element);
    element.addEventListener('keydown', keys);
    return () => {
      listScroll.top = element.scrollTop;
      element.removeEventListener('keydown', keys);
    };
  }, []);
  // Reveal the exact open thread when the place changes, never on background updates, and not
  // when the list returns to a place it already showed: the restored scroll wins then.
  const place = [current?.key, chat?.id, list.flat].join(' ');
  useEffect(() => {
    if (place === listScroll.place) return;
    listScroll.place = place;
    const element = nav.current;
    const mark =
      element?.querySelector('[aria-current="page"]') ??
      element?.querySelector('.tw-row[data-current]');
    mark?.scrollIntoView?.({ block: 'nearest' });
  }, [place]);
  return (
    <>
      <ThreadSearch
        query={query}
        setQuery={setQuery}
        narrowing={narrowing}
        narrow={narrow}
        results={list.flat ? list.visible : undefined}
        stale={list.stale}
        clear={clear}
      />
      <nav ref={nav} className="tw-list" aria-label="Threads" aria-busy={list.stale || undefined}>
        <ListStatus
          count={list.visible.length}
          flat={list.flat}
          scope={list.scope}
          narrowing={narrowing}
          query={needle}
          stale={list.stale}
          error={list.error}
          total={list.total}
          clear={clear}
        />
        {!list.total ? null : list.groups ? (
          shelfNames.map((name) => (
            <ThreadShelf key={name} name={name} rows={list.groups!.get(name)!} />
          ))
        ) : (
          <Results
            key={needle + ' ' + narrowing}
            rows={list.visible}
            onOpen={needle ? afterOpen : undefined}
          />
        )}
      </nav>
    </>
  );
};
