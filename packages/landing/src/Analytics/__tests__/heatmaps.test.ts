import { describe, expect, it } from 'vitest';
import { sanitizeEvent } from '../helpers';
import { publicLandingUrl } from '../heatmaps';

const point = { x: 100, y: 1200, target_fixed: false, type: 'click' };
const heatmap = (
  properties: Record<string, unknown> = {},
): {
  event: string;
  properties: Record<string, unknown>;
} => ({
  event: '$$heatmap',
  properties: {
    $heatmap_data: { 'https://private.invalid/?token=secret#name': [point] },
    $viewport_width: 1280,
    $viewport_height: 720,
    ...properties,
  },
});

describe('public landing heatmaps', () => {
  it('rebuilds native URL-keyed batches using fixed geometry and a fixed public homepage', () => {
    const source = heatmap({
      $current_url: 'private',
      $elements: [{ text: 'secret', href: 'private' }],
      $el_text: 'secret',
      release_sha: 'secret',
      $heatmap_data: {
        'https://private.invalid/?token=secret': [
          { ...point, text: 'secret', href: 'private', clipboard: 'secret' },
          { ...point, type: 'rageclick' },
          { ...point, type: 'deadclick' },
          { ...point, type: 'mousemove' },
        ],
      },
    });
    const clean = sanitizeEvent(source);
    expect(clean?.properties.$heatmap_data).toEqual({
      [publicLandingUrl]: ['click', 'rageclick', 'deadclick', 'mousemove'].map((type) => ({
        ...point,
        type,
      })),
    });
    expect(clean?.properties.$current_url).toBe(publicLandingUrl);
    expect(JSON.stringify(clean)).not.toMatch(/private|secret|clipboard|href|release_sha/);
    expect(source.properties.$current_url).toBe('private');
  });

  it('preserves native scrollmap links and bounded scroll measurements without raw paths', () => {
    const id = '019a019a-019a-7000-8000-019a019a019a';
    const clean = sanitizeEvent({
      event: '$pageleave',
      properties: {
        $prev_pageview_id: id,
        $prev_pageview_pathname: '/secret',
        $prev_pageview_max_scroll: 2000,
        $prev_pageview_max_scroll_percentage: 0.75,
        $prev_pageview_max_content_percentage: 1,
        $prev_pageview_last_scroll_percentage: 1.1,
        $viewport_height: 720,
        $viewport_width: 1280,
        $referrer: 'secret',
      },
    });
    expect(clean?.properties).toMatchObject({
      $prev_pageview_id: id,
      $prev_pageview_pathname: '/',
      $prev_pageview_max_scroll: 2000,
      $prev_pageview_max_scroll_percentage: 0.75,
      $prev_pageview_max_content_percentage: 1,
      $current_url: publicLandingUrl,
    });
    expect(clean?.properties).not.toHaveProperty('$prev_pageview_last_scroll_percentage');
    expect(JSON.stringify(clean)).not.toContain('secret');
    expect(sanitizeEvent({ event: '$dead_click', properties: { $el_text: 'secret' } })).toBeNull();
  });
});
