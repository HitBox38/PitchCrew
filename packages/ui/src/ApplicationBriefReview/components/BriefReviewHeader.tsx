import type { ReactNode } from 'react';

export const BriefReviewHeader = ({
  error,
  intro,
  compare,
}: {
  error: string;
  intro: string;
  compare: ReactNode;
}) => (
  <>
    {error ? (
      <p className="form-error" role="alert">
        {error}
      </p>
    ) : null}
    {intro ? (
      <div className="brief-intro">
        <p>{intro}</p>
        {compare}
      </div>
    ) : null}
  </>
);
