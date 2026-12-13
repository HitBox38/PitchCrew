import { settingsSections } from '@/SettingsPage/constants.ts';
import type { SettingEntry } from '@/SettingsPage/search.ts';
import { threadSettingEntries } from './entries.ts';
import type { View } from '@/navigation.ts';
import { BookOpen, CalendarClock, ChartNoAxesColumn, FileUser } from 'lucide-react';

const workspace = [
  {
    id: 'profile',
    label: 'Profile',
    icon: FileUser,
    keywords: 'notes sources documents import evidence',
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: BookOpen,
    keywords: 'guidance instructions assignments starter library skills.sh',
  },
  {
    id: 'routines',
    label: 'Routines',
    icon: CalendarClock,
    keywords: 'schedule scheduled tasks recurring automation',
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: ChartNoAxesColumn,
    keywords: 'career plans lessons statistics outcomes tags',
  },
] as const satisfies readonly {
  id: View;
  label: string;
  icon: typeof FileUser;
  keywords: string;
}[];

export const settingGroups = [
  { label: 'Preferences', items: settingsSections.filter((item) => item.group === 'Preferences') },
  { label: 'Workspace', items: workspace },
  { label: 'Connections', items: settingsSections.filter((item) => item.group === 'Connections') },
  { label: 'System', items: settingsSections.filter((item) => item.group === 'System') },
];

export type Destination = (typeof settingGroups)[number]['items'][number];

export interface SettingHit {
  section: Destination;
  label: string;
  category: string;
  entry?: SettingEntry;
}

const searchable = settingGroups.flatMap((group) =>
  group.items.flatMap((section) => {
    const entries = threadSettingEntries.filter((entry) => entry.section === section.id);
    const heading = entries.find((entry) => entry.label === section.label);
    return [
      {
        section,
        label: section.label,
        category: group.label,
        terms: 'keywords' in section ? section.keywords : (heading?.keywords.join(' ') ?? ''),
        entry: heading,
      },
      ...entries
        .filter((entry) => entry !== heading)
        .map((entry) => ({
          section,
          label: entry.label,
          category: section.label,
          terms: entry.keywords.join(' '),
          entry,
        })),
    ];
  }),
);

/** A result may lead to an entire workspace tool or a particular control within a section. */
export const findSettings = (query: string): SettingHit[] => {
  const search = query.toLowerCase().trim();
  if (!search) return [];
  const words = search.split(/\s+/);
  const rank = (hit: SettingHit) => {
    const label = hit.label.toLowerCase();
    return label === search ? 0 : label.startsWith(search) ? 1 : 2;
  };
  return searchable
    .filter(({ label, category, terms }) => {
      const text = `${label} ${category} ${terms}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b));
};
