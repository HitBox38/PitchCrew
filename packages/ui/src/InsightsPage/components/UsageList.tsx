import { useState, type ReactNode } from 'react';
import { Button } from '@pitchcrew/design-system/button';

const preview = 4;

export const UsageList = ({
  title,
  noun,
  hint,
  rows,
  empty,
  children,
}: {
  title: string;
  noun: 'notes' | 'skills';
  hint: string;
  rows: {
    id: string;
    name: string;
    count: number;
    total: number;
    detail: string;
    breakdown?: string;
  }[];
  empty: string;
  children?: ReactNode;
}) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="insights-usage-list" data-kind={noun}>
      <h3>
        {title}
        {rows.length > 0 && (
          <span className="insights-note">
            {rows.filter((row) => row.count > 0).length} of {rows.length}{' '}
            {noun === 'notes' ? 'cited' : 'delivered'}
          </span>
        )}
      </h3>
      <p className="insights-note">{hint}</p>
      {rows.length ? (
        <ul aria-label={title}>
          {(expanded ? rows : rows.slice(0, preview)).map((row) => (
            <li key={row.id}>
              <div>
                <span>{row.name}</span>
                <span className="insights-note">{row.detail}</span>
              </div>
              <span className="insights-weight-bar" aria-hidden="true">
                <span style={{ width: `${row.total ? (100 * row.count) / row.total : 0}%` }} />
              </span>
              <span className="numeric">
                {row.total
                  ? `${row.count} of ${row.total} ${noun === 'skills' ? 'run' : 'packet'}${row.total === 1 ? '' : 's'}`
                  : '0 runs'}
              </span>
              {row.breakdown && (
                <span className="insights-note insights-usage-agents">{row.breakdown}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="insights-note">{empty}</p>
      )}
      {children}
      {rows.length > preview && (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? `Show fewer ${noun}` : `Show all ${rows.length} ${noun}`}
        </Button>
      )}
    </section>
  );
};
