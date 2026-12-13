import { Suspense, useState } from 'react';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  TabsIndicator,
} from '@pitchcrew/design-system/tabs';
import { JobOverview } from '@/components/CardDetails/components/JobOverview.tsx';
import { JobActivity, JobApplication } from '@/components/CardDetails/sections.ts';
import { PanelLoadBoundary } from '@/LoadRecovery/index.tsx';
import type { CardDetailsModel, JobSection } from '@/components/CardDetails/types.ts';

const sections = { job: 'Posting', application: 'Application', activity: 'Activity' } as const;
export const InspectorTabs = ({ model }: { model: CardDetailsModel }) => {
  const { tab, setTab } = model;
  const [seen, mark] = useState<JobSection[]>([tab]);
  if (!seen.includes(tab)) mark([...seen, tab]);
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as JobSection)}
      className="tw-job-tabs"
    >
      <div className="tw-panel-tabs">
        <TabsList variant="line" aria-label="Job tools">
          {Object.entries(sections).map(([key, label]) => (
            <TabsTrigger value={key} key={key}>
              {label}
            </TabsTrigger>
          ))}
          <TabsIndicator />
        </TabsList>
      </div>
      {seen.map((key) => {
        const Content =
          key === 'job' ? JobOverview : key === 'activity' ? JobActivity : JobApplication;
        return (
          <TabsContent key={key} value={key} keepMounted className="tw-tab-body">
            <PanelLoadBoundary subject={sections[key]}>
              <Suspense fallback={<output>Opening {sections[key]}…</output>}>
                <Content {...model} />
              </Suspense>
            </PanelLoadBoundary>
          </TabsContent>
        );
      })}
    </Tabs>
  );
};
