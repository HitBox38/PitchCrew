import { describe, expect, it } from 'vitest';
import { settingEntries } from '@/SettingsPage/search.ts';
import { settingsSections } from '@/SettingsPage/constants.ts';
import { findSettings, settingGroups } from '../destinations.ts';

describe('thread settings navigation', () => {
  it('offers every section and workspace area exactly once', () => {
    const ids = settingGroups.flatMap((group) => group.items.map((item) => item.id));
    const expected = [
      ...settingsSections.map((section) => section.id),
      'skills',
      'insights',
      'routines',
      'profile',
    ];
    expect(ids.toSorted()).toEqual(expected.toSorted());
  });

  it('jumps to control anchors, including named section headings, without duplicate results', () => {
    for (const entry of settingEntries) {
      const exact = findSettings(entry.label).filter((hit) => hit.label === entry.label);
      expect(exact).toHaveLength(1);
      expect(exact[0].section.id).toBe(entry.section);
      expect(exact[0].entry?.target).toBe(entry.target);
    }
  });

  it.each([
    ['   ScHeDuLeD  tasks ', 'routines'],
    ['notes import', 'profile'],
    ['library', 'skills'],
    ['career plans', 'insights'],
  ])('routes %s to %s', (query, id) => {
    expect(findSettings(query)[0]?.section.id).toBe(id);
  });

  it('prioritizes the exact workspace tool above control keyword matches', () => {
    const routines = findSettings('routines');
    expect(routines[0].section.id).toBe('routines');
    expect(routines.some((item) => item.entry?.target === 'background-service-heading')).toBe(true);
    expect(findSettings('classic layout')[0].entry?.target).toBe('thread-workspace');
    expect(findSettings('working sidebar')[0].entry?.target).toBe('working-shelf');
    expect(findSettings(' ')).toEqual([]);
    expect(findSettings('unknown imaginary section')).toEqual([]);
  });
});
