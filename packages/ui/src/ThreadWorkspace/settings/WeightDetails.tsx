import { ChevronDown } from 'lucide-react';
import type { ApplicationInsights } from '@pitchcrew/core/insights';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { WeightDistribution } from '@/InsightsPage/components/WeightDistribution.tsx';

export const WeightDetails = ({ insights }: { insights: ApplicationInsights }) => (
  <Collapsible className="ui-section thread-weights">
    <h2 className="insights-tidy-heading">
      <CollapsibleTrigger className="insights-tidy-trigger">
        <span>Application weights</span>
        <span className="insights-note">Unrated applications count as neutral</span>
        <ChevronDown size={16} aria-hidden="true" />
      </CollapsibleTrigger>
    </h2>
    <CollapsibleContent>
      <WeightDistribution insights={insights} />
    </CollapsibleContent>
  </Collapsible>
);
