import type { Card, Run } from '@pitchcrew/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PacketUsage } from '../components/PacketUsage.tsx';
import { packetUsage } from '../packet-usage.ts';
import { skillUsageFor } from '@/lib/skill-usage.ts';

const note = 'projects.md';
const profile = [
  { name: note, content: 'abcdefghij' },
  { name: 'other.md', content: 'xyz' },
];
const skills = [
  { id: 'a', name: 'Writing' },
  { id: 'b', name: 'Formatting' },
];
const roles = [
  { id: 'scout', name: 'Scout' },
  { id: 'submitter', name: 'Submitter' },
];
const turn = (roleId: string, skillUsage: Run['skillUsage'], cardId: string | null = null) =>
  ({ roleId, cardId, skillUsage, startedAt: '2026-02-03T00:00:00Z' }) as Run;
const citation = (quote: string, source = note) => ({ source, quote, claim: quote });
const card = (id: string, change: Partial<Card> = {}): Card =>
  ({
    id,
    createdAt: '2026-02-01T00:00:00Z',
    tags: ['React'],
    packet: { claims: [citation('abcd'), citation('abcd'), citation('cdef')] },
    ...change,
  }) as Card;

it('uses each filtered job’s current packet once and merges exact quotes across packets', () => {
  const report = packetUsage(
    [
      card('a'),
      card('b', {
        packet: {
          ...card('a').packet!,
          claims: [citation('efg'), citation('ij'), citation('old', 'gone.md')],
        },
      }),
      card('sample', { sample: true }),
      card('deleted', { deletedAt: '2026-02-11T00:00:00Z' }),
      card('empty', { packet: null }),
      card('wrong tag', { tags: ['UX'] }),
      card('old', { createdAt: '2026-01-31T00:00:00Z' }),
      card('later', { createdAt: '2026-02-02T00:00:00Z' }),
    ],
    profile,
    skills,
    { tag: 'react', from: '2026-02-01', to: '2026-02-01' },
    [],
    roles,
  );
  expect(report.packets).toBe(2);
  expect(report.notes).toEqual([
    { name: note, cited: 2, coverage: 0.9 },
    { name: 'gone.md', cited: 1, coverage: null },
    { name: 'other.md', cited: 0, coverage: 0 },
  ]);
  expect(report.tracked).toBe(0);
  const html = renderToStaticMarkup(createElement(PacketUsage, { report, filtered: true }));
  expect(html).toContain('90% of current text quoted');
  expect(html).toContain('No skill assignments match these filters.');
  expect(html).not.toContain('abcdefghij');
});

it('shows never-read skills, excludes untracked drafts, and keeps changed notes honest', () => {
  const report = packetUsage(
    [
      card('old'),
      card('one', {
        packetSkills: [
          { id: 'a', delivery: 'automatic' },
          { id: 'b', delivery: 'available' },
        ],
      }),
      card('two', { packetSkills: [{ id: 'a', delivery: 'selected' }] }),
      card('three', { packetSkills: [{ id: 'a', delivery: 'on_demand' }] }),
      card('none', { packetSkills: [] }),
    ],
    [{ name: note, content: 'Rewritten' }],
    skills,
    {},
    [
      turn('scout', undefined),
      turn(
        'scout',
        [
          { id: 'a', delivery: 'automatic' },
          { id: 'b', delivery: 'available' },
        ],
        'one',
      ),
      turn('submitter', [{ id: 'a', delivery: 'selected' }]),
      turn('scout', [{ id: 'a', delivery: 'on_demand' }]),
      turn('scout', []),
    ],
    roles,
  );
  expect(report.tracked).toBe(4);
  expect(report.skills).toEqual([
    {
      ...skills[0],
      assigned: 3,
      delivered: 3,
      automatic: 1,
      selected: 1,
      on_demand: 1,
      drafts: 3,
      agents: [
        { name: 'Scout', count: 2 },
        { name: 'Submitter', count: 1 },
      ],
    },
    {
      ...skills[1],
      assigned: 1,
      delivered: 0,
      automatic: 0,
      selected: 0,
      on_demand: 0,
      drafts: 0,
      agents: [],
    },
  ]);
  const html = renderToStaticMarkup(createElement(PacketUsage, { report, filtered: false }));
  expect(html).toContain('Quotes no longer match this note');
  expect(html).toContain('Scout × 2 · Submitter × 1 · In 3 latest packets');
  expect(html).toContain('1 automatic · 1 selected · 1 on demand');
  expect(html).toContain('Available but never read');
});

it('uses run dates for skill counts and includes unlinked work outside tag filters even without a packet', () => {
  const cards = [
    card('a', { packet: null }),
    card('s', { sample: true }),
    card('d', { deletedAt: '2026-02-02' }),
  ];
  const runs = ['a', 's', 'd', null].map((id) =>
    turn('submitter', [{ id: 'a', delivery: 'on_demand' }], id),
  );
  const report = packetUsage(cards, [], skills, { from: '2026-02-02' }, runs, roles);
  expect(report.packets).toBe(0);
  expect(report.skills[0].delivered).toBe(2);
  expect(renderToStaticMarkup(createElement(PacketUsage, { report, filtered: true }))).toContain(
    'Submitter × 2',
  );
  expect(packetUsage(cards, [], skills, { tag: 'React' }, runs, roles).tracked).toBe(1);
  expect(packetUsage(cards, [], skills, { to: '2026-02-02' }, runs, roles).tracked).toBe(0);
});

it('handles whitespace tags, invalid run dates, out-of-range packet runs, and single-skill lookups', () => {
  const submitted = card('submitted', {
    createdAt: '2026-01-15T00:00:00Z',
    tracking: { submittedAt: '2026-03-10T00:00:00Z' } as Card['tracking'],
    packetSkills: [{ id: 'a', delivery: 'automatic' }],
  });
  const unlinked = turn('scout', [{ id: 'a', delivery: 'on_demand' }], null);
  const invalidDate = {
    ...turn('submitter', [{ id: 'a', delivery: 'on_demand' }], null),
    startedAt: 'not-a-date',
  };
  const whitespace = packetUsage([submitted], [], skills, { tag: '   ' }, [unlinked], roles);
  expect(whitespace.tracked).toBe(1);
  expect(whitespace.skills).toHaveLength(2);

  const marchOnly = packetUsage(
    [submitted],
    [],
    skills,
    { from: '2026-03-01', to: '2026-03-31' },
    [unlinked, invalidDate],
    roles,
  );
  expect(marchOnly.tracked).toBe(0);
  expect(marchOnly.skills[0]).toMatchObject({ id: 'a', assigned: 0, drafts: 1 });
  const html = renderToStaticMarkup(
    createElement(PacketUsage, { report: marchOnly, filtered: true }),
  );
  expect(html).toContain('No runs in this date range');
  expect(html).not.toContain('No recorded assignments');

  expect(skillUsageFor('a', [submitted], [unlinked], roles)).toEqual({
    assigned: 1,
    delivered: 1,
    agents: [{ name: 'Scout', count: 1 }],
  });
});
