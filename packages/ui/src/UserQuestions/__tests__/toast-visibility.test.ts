import { afterEach, expect, it, vi } from 'vitest';
import {
  clearVisibleQuestionToast,
  getVisibleQuestionToasts,
  setVisibleQuestionToast,
  subscribeQuestionToastVisibility,
} from '../toast-visibility.ts';

const owners: symbol[] = [];
const owner = () => {
  const value = Symbol('fixture dock');
  owners.push(value);
  return value;
};
afterEach(() => owners.splice(0).forEach(clearVisibleQuestionToast));

it('retains other owners and a stable snapshot when the same dock is republished', () => {
  const first = owner(),
    second = owner(),
    changed = vi.fn();
  const unsubscribe = subscribeQuestionToastVisibility(changed);
  setVisibleQuestionToast(first, 'question-message');
  const snapshot = getVisibleQuestionToasts();
  setVisibleQuestionToast(first, 'question-message');
  setVisibleQuestionToast(second, 'question-message');
  clearVisibleQuestionToast(first);
  expect(getVisibleQuestionToasts()).toBe(snapshot);
  expect(changed).toHaveBeenCalledTimes(1);
  clearVisibleQuestionToast(second);
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
});
