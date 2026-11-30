import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Analytics } from '..';

vi.mock('next/web-vitals', () => ({ useReportWebVitals: vi.fn() }));
vi.mock('../hooks/useAnalytics', () => ({
  useAnalytics: () => ({ enabled: true, available: true, toggle: vi.fn() }),
}));

it('describes measured activity accessibly alongside the opt-out action', () => {
  const html = renderToStaticMarkup(createElement(Analytics));
  expect(html).toContain('Opt out of analytics');
  expect(html).toContain('aria-describedby="website-analytics-description"');
  expect(html).toContain('id="website-analytics-description"');
  expect(html).toMatch(
    /visits, download clicks, page performance, pointer movement, and scrolling/,
  );
});
