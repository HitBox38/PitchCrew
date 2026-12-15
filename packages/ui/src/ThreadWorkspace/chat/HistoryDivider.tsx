import type { ReactNode } from 'react';

/** A quiet rule with an action in it: loads more of the conversation where it sits. */
export const HistoryDivider = ({
  children,
  busy,
  error,
  onClick,
}: {
  children: ReactNode;
  busy?: boolean;
  error?: string;
  onClick: () => void;
}) => (
  <div className="tc-divider">
    <button type="button" aria-disabled={busy || undefined} onClick={busy ? undefined : onClick}>
      <span>{children}</span>
    </button>
    {error ? <p role="alert">{error}</p> : null}
  </div>
);
