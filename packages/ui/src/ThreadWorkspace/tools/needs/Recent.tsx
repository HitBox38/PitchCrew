import { InlineNotices, type Notices } from './Notices.tsx';
import { Link } from '@tanstack/react-router';
import { History } from 'lucide-react';
import { sinceEmpty, sinceExplainer, sinceShown, type SinceLine as Entry } from '@/lib/since.ts';
import { SinceLine } from '@/HomePage/components/SinceSection/components/SinceLine.tsx';
import { sinceDays, sinceWindowTitle } from '@/HomePage/components/SinceSection/helpers.ts';
import type { HomeLinks } from '@/HomePage/components/HomeRail/types.ts';
import type { HomeSince } from '@/HomePage/hooks/useHome.ts';
import { ToolEmpty } from '../ToolEmpty.tsx';

const destination = (target: Entry['target']) => {
  if (!target) return;
  if ('item' in target) return 'Show in Waiting';
  if ('cardId' in target) return 'Job tools';
  if ('to' in target && target.to === '/pipeline') return 'Manage jobs';
};

export const Recent = ({
  notices,
  lines,
  range,
  now,
  links,
  summary,
}: HomeSince & { now: number; links: HomeLinks; notices: Notices }) => {
  const { shown, more } = sinceShown(lines);
  return (
    <div className="tw-tool-column">
      <div className="tw-tool-line">
        <span className="quiet" title={sinceWindowTitle(range)}>
          {range.label}
        </span>
        <span className="tw-fill" />
        <Link to="/inbox" search={{ view: 'history' }}>
          Decision history
        </Link>
        <Link to="/activity">{more?.text ?? 'All activity'}</Link>
      </div>
      <InlineNotices {...notices} />
      {shown.length ? (
        <section className="tw-recent" aria-label={summary || 'Recent activity'}>
          {sinceDays(shown, now).map((group) => (
            <div key={group.label}>
              <h2 className="tw-tool-label">{group.label}</h2>
              <ol className="home-since-lines">
                {group.lines.map((line) => (
                  <SinceLine
                    key={line.id}
                    line={line}
                    links={links}
                    hint={destination(line.target)}
                  />
                ))}
              </ol>
            </div>
          ))}
        </section>
      ) : notices.items.length ? null : (
        <ToolEmpty icon={History} title={sinceEmpty(range)}>
          <p>{sinceExplainer}</p>
        </ToolEmpty>
      )}
    </div>
  );
};
