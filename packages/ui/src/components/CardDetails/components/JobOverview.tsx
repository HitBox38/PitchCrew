import { CrewAssessment } from './CrewAssessment.tsx';
import { PostingText } from './PostingText.tsx';
import { JobMetadata } from './JobMetadata.tsx';
import type { JobOverviewProps } from '../types.ts';
import { AccordionSection } from '@pitchcrew/design-system/accordion';
import { Skeleton } from '@pitchcrew/design-system/skeleton';

/** The scored read leads, so a lead's decision sits beside its evidence; then the posting itself. */
export const JobOverview = (model: JobOverviewProps) => {
  const { card } = model;
  return (
    <div className="detail-job">
      {/* Before drafting, feedback is Scout's read; afterwards Writer and Reviewer notes replace it
          and are shown with the documents and reviews they are about. */}
      {card.feedback.length && (card.state === 'lead' || card.state === 'shortlisted') ? (
        <CrewAssessment notes={card.feedback} />
      ) : null}
      <section>
        <h3>About the role</h3>
        {/* The saved posting text exactly as stored, set as readable prose. It alone loads after
            the sheet opens; a failed load or refresh leaves the area empty under the sheet's Retry
            alert, so an older posting is never shown as current. */}
        {model.sourceError ? null : model.sourceReady ? (
          <PostingText
            text={
              card.description || 'No description was added. Open the original posting for details.'
            }
          />
        ) : (
          <div aria-busy="true" className="grid gap-3">
            <output className="sr-only">Loading posting…</output>
            <Skeleton className="h-3 w-full motion-reduce:animate-none" />
            <Skeleton className="h-3 w-11/12 motion-reduce:animate-none" />
            <Skeleton className="h-3 w-4/5 motion-reduce:animate-none" />
            <Skeleton className="h-3 w-2/3 motion-reduce:animate-none" />
          </div>
        )}
        {card.tags.length ? (
          <div className="tags flex flex-wrap gap-1">
            {card.tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        ) : null}
      </section>
      <AccordionSection className="detail-source" heading="Posting and source details">
        <JobMetadata card={card} />
        <p className="quiet">Added {new Date(card.createdAt).toLocaleString()}</p>
      </AccordionSection>
    </div>
  );
};
