import { useState } from 'react';
import { useThreadFrame } from '../context.ts';
import type { ThreadRow } from '../threads.ts';
import { ThreadLink } from './ThreadLink.tsx';

const page = 40;

/** Search and narrowing results, flat and in rank order, a page at a time. */
export const Results = ({
  rows,
  answers,
  onOpen,
}: {
  rows: ThreadRow[];
  /** A new search or narrowing starts again at one page, without remounting the rows. */
  answers: string;
  onOpen?: () => void;
}) => {
  const { current, chat } = useThreadFrame();
  const [limit, setLimit] = useState(page);
  const [paged, setPaged] = useState(answers);
  if (paged !== answers) {
    setPaged(answers);
    setLimit(page);
  }
  const end = Math.max(limit, rows.findIndex((row) => row.key === current?.key) + 1);
  return (
    <>
      {rows.slice(0, end).map((row) => (
        <ThreadLink
          key={row.key}
          selected={row.key === current?.key}
          active={row.key === current?.key ? chat?.id : undefined}
          row={row}
          reveal={answers}
          onOpen={onOpen}
        />
      ))}
      {rows.length > end && (
        <button
          type="button"
          className="tw-list-note tw-more-rows"
          onClick={() => setLimit(end + page)}
        >
          Show {Math.min(rows.length - end, page)} more
        </button>
      )}
    </>
  );
};
