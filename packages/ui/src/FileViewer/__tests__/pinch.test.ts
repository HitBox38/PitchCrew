import { expect, test } from 'vitest';
import { createPinch } from '../pinch.ts';

test('adds pinch deltas up to one zoom step in the gesture’s direction', () => {
  const step = createPinch();
  expect(step({ deltaY: -15, timeStamp: 0 })).toBe(0);
  expect(step({ deltaY: -15, timeStamp: 16 })).toBe(0);
  expect(step({ deltaY: -15, timeStamp: 32 })).toBe(1);
  expect(step({ deltaY: 120, timeStamp: 48 })).toBe(-1);
});
