import { settingEntries, type SettingEntry } from '@/SettingsPage/search.ts';

export const workingShelfEntry: SettingEntry = {
  label: 'Group working threads',
  section: 'general',
  target: 'working-shelf',
  keywords: ['sidebar', 'shelf', 'active', 'running'],
};

export const threadSettingEntries = [...settingEntries, workingShelfEntry];
