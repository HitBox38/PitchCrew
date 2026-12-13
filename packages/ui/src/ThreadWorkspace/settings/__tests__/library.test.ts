import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import {
  jobPostingCheckRoutine,
  originalJobPostingCheckContent,
} from '@pitchcrew/core/base-routines';
import type { SkillsViewModel } from '@/SkillsView/types.ts';
import { SkillLibrary } from '../SkillLibrary.tsx';
import { routineSummary, Schedule } from '../Schedule.tsx';

vi.mock('@/RoutinesPage/components/RoutineMenu.tsx', () => ({ RoutineMenu: () => null }));

const skills = (updatesOnly = false, query = '') =>
  renderToStaticMarkup(
    createElement(SkillLibrary, {
      data: { skills: [], roles: [] },
      skills: [],
      filter: 'all',
      updatesOnly,
      pending: new Set(),
      query,
      setEditing: vi.fn(),
    } as unknown as SkillsViewModel),
  );

it('offers starter choices immediately and keeps a manual check without extra status rows', () => {
  const html = skills();
  expect(html).toContain('Add career-fit-assessment');
  expect(html).toContain('Career fit assessment');
  expect(skills(false, 'no matching title whatsoever')).toContain(
    'No starter skills match your search.',
  );
  expect(html).toMatch(/Show all \d+ starter skills/);
  expect(html).not.toContain('Import cover-letter');
  expect(skills(false, 'cover-letter')).toContain('Import cover-letter');
  expect(html).toContain('Check now');
  expect(html).not.toContain('Updates only');
  expect(html).not.toContain('No known updates');
});

it('keeps a way out of a stale deep link to pending skill updates', () => {
  const html = skills(true);
  expect(html).toContain('Clear filters');
  expect(html).not.toContain('Updates only (0)');
});

it('describes both seeded versions of the posting check and preserves custom instructions', () => {
  const summary = routineSummary(jobPostingCheckRoutine);
  expect(summary).toContain('Checks saved links');
  expect(summary).not.toContain('in_review');
  expect(
    routineSummary({ ...jobPostingCheckRoutine, content: originalJobPostingCheckContent }),
  ).toBe(summary);
  const content = 'Only count postings I bookmarked today.';
  expect(routineSummary({ ...jobPostingCheckRoutine, content })).toBe(content);
});

it('lets the off switch explain an idle routine but still reports failures', () => {
  const render = (error: string) =>
    renderToStaticMarkup(
      createElement(Schedule, {
        data: { roles: [], runs: [], cards: [], tasks: [] },
        controller: {},
        routine: {
          ...jobPostingCheckRoutine,
          enabled: false,
          nextRunAt: '2027-01-01T00:00:00Z',
          error,
        },
      } as unknown as ComponentProps<typeof Schedule>),
    );
  const idle = render('');
  expect(idle).toContain('aria-checked="false"');
  expect(idle).not.toContain('Paused');
  expect(idle.indexOf('Checks saved links')).toBeLessThan(idle.indexOf('thread-schedule-meta'));
  expect(render('An error occurred')).toContain('Needs attention');
});
