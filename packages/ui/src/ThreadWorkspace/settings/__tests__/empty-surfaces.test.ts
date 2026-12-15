import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ProfileSectionProps } from '@/components/ProfileView/types.ts';
import { Insights } from '../Insights.tsx';
import { Note } from '../Note.tsx';

const search = vi.hoisted(() => ({ tag: '', total: 0 }));
vi.mock('@/InsightsPage/hooks/useInsightsPage.ts', () => ({
  useInsightsPage: () => ({
    insights: {
      total: search.total,
      outcomes: { pending: 1, positive: 0, negative: 0, neutral: 0 },
    },
    lessons: {},
    usage: { packets: 0, tracked: 0, notes: [], skills: [] },
    cards: [],
    tags: [],
    search,
    filtered: !!search.tag,
    change: vi.fn(),
  }),
}));
vi.mock('@/InsightsPage/components/InsightsTidyUp.tsx', () => ({ InsightsTidyUp: () => null }));
vi.mock('../Plans.tsx', () => ({ Plans: () => 'Career plans' }));

it('starts with outcomes, keeps zero-count breakdowns out of the empty state and reveals active filters', () => {
  Object.assign(search, { tag: '', total: 0 });
  const render = () => renderToStaticMarkup(createElement(Insights));
  const blank = render();
  expect(blank).toContain('Application outcomes');
  expect(blank.indexOf('Application outcomes')).toBeLessThan(blank.indexOf('Career plans'));
  expect(blank).not.toContain('No weighted applications');
  expect(blank).not.toContain('Applied from');
  search.tag = 'Engineering';
  const filtered = render();
  expect(filtered).toContain('Applied from');
  expect(filtered).toContain('Clear filters');
  expect(filtered).toContain('No applications match these filters.');
  expect(filtered).toContain('No packets match these filters.');
});

it('keeps filters reachable for a single application and groups weights under a disclosure', () => {
  Object.assign(search, { tag: '', total: 1 });
  const html = renderToStaticMarkup(createElement(Insights));
  expect(html).toContain('Filters');
  expect(html).toContain('This application is still in progress.');
  expect(html).not.toContain('<dl');
  expect(html).not.toContain('Applied from');
  expect(html).toContain('insights-tidy-trigger');
  expect(html).toContain('Application weights');
  expect(html).not.toContain('insights-weight-list');
});

it('shows one writing action on a blank profile alongside source import and the explorer toggle', () => {
  const model = {
    controller: { data: { profile: [] }, sourceController: { proposals: [] } },
    workspace: { explorerVisible: false },
    tree: { selectedFolder: '' },
  } as unknown as ProfileSectionProps;
  const html = renderToStaticMarkup(createElement(Note, model));
  expect(html.match(/Start writing/g)).toHaveLength(1);
  expect(html).not.toContain('New note');
  expect(html.match(/Import from GitHub or Drive/g)).toHaveLength(1);
  expect(html).toContain('<h2>Profile notes</h2>');
  expect(html).toContain('Browse notes');
});
