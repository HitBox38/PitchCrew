import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { General } from '../General.tsx';

vi.mock('@/Onboarding/hooks/useOnboarding.ts', () => ({
  useOnboarding: () => ({ data: { onboarding: { status: 'dismissed' } } }),
}));

afterEach(() => vi.unstubAllGlobals());

it('keeps the switch and preference anchors available in the alternate layout', () => {
  vi.stubGlobal('window', {});
  const html = renderToStaticMarkup(createElement(General));
  for (const target of [
    'thread-workspace',
    'appearance-heading',
    'chat-reading-width',
    'working-shelf',
    'notification-sounds',
    'show-introduction',
  ])
    expect(html).toContain(`id="${target}"`);
  expect(html).toContain('aria-labelledby="thread-workspace-label"');
  expect(html).toContain('aria-labelledby="working-shelf-label"');
  expect(html).toContain('Group working threads');
  expect(html.indexOf('Chat reading width')).toBeLessThan(html.indexOf('Group working threads'));
  expect(html.indexOf('Group working threads')).toBeLessThan(html.indexOf('App behavior'));
  expect(html.indexOf('Show introduction')).toBeLessThan(html.lastIndexOf('</section>'));
  expect(html).toMatch(/<button(?=[^>]*id="thread-workspace")(?=[^>]*role="switch")/);
  expect(html).not.toContain('id="ask-on-close"');
});

it('makes the close preference available when supported by the desktop host', () => {
  vi.stubGlobal('window', { pitchcrewSetAskOnClose: vi.fn() });
  const html = renderToStaticMarkup(createElement(General));
  expect(html).toContain('id="ask-on-close"');
});
