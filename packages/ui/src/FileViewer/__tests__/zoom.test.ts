import { expect, test } from 'vitest';
import { shownZoom, steppedZoom } from '../zoom.ts';

test('zoom steps move to the next preset from the percentage on screen', () => {
  expect(shownZoom({ zoom: 100 }, 1.18)).toBe(118);
  expect(steppedZoom(118, 1)).toBe(125);
  expect(steppedZoom(118, -1)).toBe(100);
  expect(steppedZoom(125, 1)).toBe(150);
  expect(steppedZoom(400, 1)).toBe(400);
  expect(steppedZoom(40, -1)).toBe(25);
  // A fit beyond the presets never steps backwards.
  expect(steppedZoom(460, 1)).toBe(460);
  expect(steppedZoom(460, -1)).toBe(400);
  expect(steppedZoom(18, -1)).toBe(18);
  expect(steppedZoom(18, 1)).toBe(50);
});
