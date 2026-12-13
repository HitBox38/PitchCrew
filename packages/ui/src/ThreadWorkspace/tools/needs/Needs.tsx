import { useNotificationItems } from '@/Notifications/hooks/useNotificationItems.ts';
import { useRef, useState } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@pitchcrew/design-system/tabs';
import { useHome, type HomeModel } from '@/HomePage/hooks/useHome.ts';
import { useDesk } from '@/HomePage/hooks/useDesk.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { WorkingNow } from '@/HomePage/components/HomeRail/components/WorkingNow.tsx';
import { UpNext } from '@/HomePage/components/HomeRail/components/UpNext.tsx';
import { CrewLine } from '@/HomePage/components/HomeRail/components/CrewLine.tsx';
import { Waiting } from './Waiting.tsx';
import { Recent } from './Recent.tsx';
import { Setup } from './Setup.tsx';
import './needs.css';

const Desk = ({ data, items, rail, now, since }: HomeModel) => {
  const tray = useRef<HTMLDivElement>(null);
  const notices = useNotificationItems();
  const desk = useDesk(items, tray);
  const openCard = useWorkspaceStore((state) => state.openCard);
  const [tab, setTab] = useState('waiting');
  const item = useSearch({ from: '/' }).item;
  // A direct link can arrive while a secondary tab is visible. Expose the target before
  // useDesk focuses the request and consumes the URL parameter.
  if (item && tab !== 'waiting') setTab('waiting');
  const links = {
    show: (key: string) => {
      setTab('waiting');
      desk.show(key);
    },
    openCard,
  };
  return (
    <Tabs className="tw-needs" value={tab} onValueChange={(value) => setTab(String(value))}>
      <TabsList variant="line" className="tw-tool-tabs" aria-label="Workspace overview">
        <TabsTrigger value="waiting">Waiting</TabsTrigger>
        <TabsTrigger value="work">Crew at work</TabsTrigger>
        <TabsTrigger value="recent">
          Since last visit
          {notices.unread.length > 0 && (
            <span className="tw-notice-dot">
              <span className="sr-only">Unread notifications</span>
            </span>
          )}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="waiting" keepMounted className="tw-tool-scroll workspace-body">
        <div className="tw-tool-column">
          {data.onboarding?.status === 'setup' ? <Setup /> : null}
          <Waiting data={data} desk={desk} tray={tray} now={now} />
        </div>
      </TabsContent>
      <TabsContent value="work" className="tw-tool-scroll">
        <div className="tw-tool-column tw-work-list">
          <WorkingNow rail={rail} now={now} links={links} />
          <UpNext rail={rail} links={links} />
          <CrewLine crew={rail.crew} />
          <div className="tw-tool-line">
            <Link to="/pipeline">Manage jobs</Link>
            <span className="quiet">{rail.pipeline.open} open</span>
            {rail.pipeline.notScored > 0 && (
              <Link to="/pipeline" search={{ view: 'not-scored' }}>
                {rail.pipeline.notScored} not scored
              </Link>
            )}
          </div>
        </div>
      </TabsContent>
      <TabsContent value="recent" className="tw-tool-scroll">
        <Recent notices={notices} {...since} links={links} now={now} />
      </TabsContent>
    </Tabs>
  );
};

export const Needs = () => {
  const home = useHome();
  return home ? <Desk {...home} /> : null;
};
