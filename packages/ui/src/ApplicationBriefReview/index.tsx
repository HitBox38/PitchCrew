import { Collapsible } from '@pitchcrew/design-system/collapsible';
import { BriefActions } from './components/BriefActions.tsx';
import { CompareTrigger, OriginalPosting } from './components/OriginalPosting.tsx';
import { FlaggedSource } from './components/FlaggedSource.tsx';
import { BriefFields } from './components/BriefFields.tsx';
import { BriefFooter } from './components/BriefFooter.tsx';
import { BriefReviewHeader } from './components/BriefReviewHeader.tsx';
import { BriefSummary } from './components/BriefSummary.tsx';
import { RequirementFields } from './components/RequirementFields.tsx';
import { FormPreparation } from './components/FormPreparation.tsx';
import { briefReviewSections, revealComparison } from './helpers.ts';
import type { ApplicationBriefReviewProps } from './types.ts';

/**
 * Compare with posting puts the saved posting beside the brief (above it on narrow sheets), since
 * Pitchcrew cannot tell whether the posting it extracted from is complete.
 */
export const ApplicationBriefReview = ({
  card,
  model,
  comparing = false,
  onCompare,
  onEditJob,
  dockOffers,
  posting,
}: ApplicationBriefReviewProps) => {
  const { draft, setDraft, loaded, editing, confirmed } = model;
  const sections = briefReviewSections({
    loaded,
    editing,
    confirmed,
    hasAvailableRole: model.available.length > 0,
    hasCompare: Boolean(onCompare),
  });
  const compare = sections.canCompare ? <CompareTrigger comparing={comparing} /> : null;
  const toolsCompare = sections.intro ? null : compare;
  return (
    <Collapsible
      open={comparing}
      onOpenChange={(open, details) => {
        onCompare?.(open);
        if (open) revealComparison(details.event.target);
      }}
      className="brief-compare"
    >
      <OriginalPosting description={card.description} {...posting} />
      <section className="brief-review form grid gap-3" aria-label="Application brief review">
        {/* The Application step row titles this section; the heading keeps it navigable. */}
        <h3 className="sr-only">Application brief</h3>
        <BriefReviewHeader error={model.error} intro={sections.intro} compare={compare} />
        {sections.showSummary ? <BriefSummary value={model.summary} /> : null}
        <FlaggedSource items={draft.flagged} />
        {sections.extractFirst ? (
          <BriefActions model={model} card={card} dockExtracts={dockOffers?.extract} />
        ) : null}
        {editing ? (
          <>
            <BriefFields value={draft.brief} change={(brief) => setDraft({ ...draft, brief })} />
            <RequirementFields
              value={draft.requirements}
              change={(requirements) => setDraft({ ...draft, requirements })}
            />
          </>
        ) : null}
        {/* Brief, requirements, then the form: the order confirmation adopts them in. */}
        <FormPreparation model={model} card={card} onEditJob={onEditJob} />
        <BriefFooter
          card={card}
          model={model}
          compare={toolsCompare}
          dockWrites={dockOffers?.write}
          showFallbackActions={sections.showFallbackActions}
        />
      </section>
    </Collapsible>
  );
};
