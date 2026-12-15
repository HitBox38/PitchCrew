import { ListFilter } from 'lucide-react';
import { outcomes, type ApplicationInsights } from '@pitchcrew/core/insights';
import { Button } from '@pitchcrew/design-system/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { Plans } from './Plans.tsx';
import { useInsightsPage } from '@/InsightsPage/hooks/useInsightsPage.ts';
import { outcomeHints } from '@/InsightsPage/constants.ts';
import { InsightsFilters } from '@/InsightsPage/components/InsightsFilters.tsx';
import { InsightsTidyUp } from '@/InsightsPage/components/InsightsTidyUp.tsx';
import { TagScoreboard } from '@/InsightsPage/components/TagScoreboard.tsx';
import { WeightDetails } from './WeightDetails.tsx';
import { RecentLessons } from '@/InsightsPage/components/RecentLessons.tsx';
import { PacketUsage } from '@/InsightsPage/components/PacketUsage.tsx';
import './insights.css';

const Outcomes = ({ insights, filtered }: { insights: ApplicationInsights; filtered: boolean }) => {
  const { total } = insights;
  return (
    <section aria-labelledby="thread-outcomes">
      <div className="thread-pref-tools">
        <h2 id="thread-outcomes">Application outcomes</h2>
        {total > 0 && (
          <span className="thread-pref-summary">
            {total} {total === 1 ? 'application' : 'applications'} ·{' '}
            {total - insights.outcomes.pending} decided
          </span>
        )}
        <CollapsibleTrigger render={<Button size="sm" variant={filtered ? 'outline' : 'ghost'} />}>
          {(filtered || total > 1) && <ListFilter />} {filtered ? 'Filters active' : 'Filters'}
        </CollapsibleTrigger>
      </div>
      {total > 0 && insights.outcomes.pending === total ? (
        <p className="thread-pref-summary thread-insights-empty">
          {total === 1 ? 'This application is' : 'All ' + total + ' applications are'} still in
          progress. As you update job statuses, you’ll see how many lead to interviews and offers.
        </p>
      ) : total ? (
        <dl className="thread-outcomes">
          {outcomes.map((outcome) => {
            const count = insights.outcomes[outcome];
            if (!count) return null;
            return (
              <div key={outcome}>
                <dt>{outcomeHints[outcome]}</dt>
                <dd>
                  <span aria-hidden="true">
                    <i style={{ width: `${(100 * count) / total}%` }} />
                  </span>
                  {count}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <output className="thread-pref-summary thread-insights-empty">
          {filtered
            ? 'No applications match these filters.'
            : 'Outcomes will appear as you track real applications. Sample jobs are excluded.'}
        </output>
      )}
    </section>
  );
};

export const Insights = () => {
  const model = useInsightsPage();
  const { insights, cards } = model;
  if (!cards || !insights) return null;
  return (
    <div className="thread-pref-scroll">
      <div className="thread-pref-column thread-insights">
        <Collapsible defaultOpen={model.filtered || !!model.search.sort}>
          <Outcomes insights={insights} filtered={model.filtered} />
          <CollapsibleContent>
            <InsightsFilters {...model} />
          </CollapsibleContent>
        </Collapsible>
        <Plans />
        <PacketUsage report={model.usage} filtered={model.filtered} />
        {insights.total > 0 && (
          <>
            {insights.tagCount > 0 && <TagScoreboard insights={insights} change={model.change} />}
            {Object.values(model.lessons).some((group) => group.length > 0) && (
              <RecentLessons lessons={model.lessons} />
            )}
            <WeightDetails insights={insights} />
          </>
        )}
        <InsightsTidyUp cards={cards} tags={model.tags} />
      </div>
    </div>
  );
};
