import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect, vi } from 'vitest';
import { SettingsNav } from '../SettingsNav.tsx';

const location = vi.hoisted(() => ({ view: 'settings', section: undefined as string | undefined }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useMatches: ({ select }: { select: (value: unknown) => unknown }) =>
    select([{ staticData: {} }, { staticData: { view: location.view } }]),
  useSearch: ({ select }: { select: (value: unknown) => unknown }) =>
    select({ section: location.section }),
}));
vi.mock('@pitchcrew/design-system/sidebar', () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock('@/hooks/useAttention.ts', () => ({ useAttention: () => [] }));

it.each([
  ['settings', undefined, 'General'],
  ['settings', 'privacy', 'Privacy'],
  ['profile', undefined, 'Profile'],
  ['skills', undefined, 'Skills'],
  ['routines', undefined, 'Routines'],
  ['insights', undefined, 'Insights'],
])('marks exactly one destination for %s and section %s', (view, section, expected) => {
  Object.assign(location, { view, section });
  const html = renderToStaticMarkup(createElement(SettingsNav, { onBack: vi.fn() }));
  expect(html).toContain('Search settings');
  expect(html).toContain('Back to threads');
  const selected = html.match(/<button[^>]*aria-current="page".*?<\/button>/g);
  expect(selected).toHaveLength(1);
  expect(selected?.[0]).toContain(expected);
});
