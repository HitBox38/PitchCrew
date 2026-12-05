import type { ViewerFile, ViewerSettings } from './types.ts';

export type MoreControlAction =
  | 'rotate'
  | 'thumbnails'
  | 'copySelection'
  | 'copyAll'
  | 'copySource'
  | 'wrap';

export interface MoreControlItem {
  id: MoreControlAction;
  label: string;
}

export const moreControlItems = (
  file: ViewerFile,
  settings: ViewerSettings,
  phone: boolean,
): MoreControlItem[] => {
  const items: MoreControlItem[] = [];
  if (file.kind === 'pdf' || file.kind === 'image') {
    items.push({ id: 'rotate', label: 'Rotate view' });
  }
  if (file.kind === 'pdf' && !phone) {
    items.push({
      id: 'thumbnails',
      label: `${settings.thumbnails ? 'Hide' : 'Show'} page thumbnails`,
    });
  }
  if (file.kind !== 'image') {
    items.push({ id: 'copySelection', label: 'Copy selection' });
  }
  if (file.kind === 'markdown' || file.kind === 'text') {
    items.push({ id: 'copyAll', label: 'Copy all' });
  }
  if (file.text !== undefined && file.kind !== 'text') {
    items.push({
      id: 'copySource',
      label: file.kind === 'markdown' ? 'Copy Markdown' : 'Copy source',
    });
  }
  if (file.kind === 'text' || settings.mode === 'source') {
    items.push({
      id: 'wrap',
      label: settings.wrap ? 'Turn off line wrap' : 'Wrap lines',
    });
  }
  return items;
};
