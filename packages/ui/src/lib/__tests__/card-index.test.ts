import { expect, it } from 'vitest';
import { cardIndex } from '../card-index.ts';

type Item = { id: string; cardId: string | null; status: string };
const running = cardIndex<Item>((item) => item.status === 'running');

it('keeps the first matching item per job, as find would, and skips items without a job', () => {
  const list: Item[] = [
    { id: 'a', cardId: 'job-1', status: 'completed' },
    { id: 'b', cardId: 'job-1', status: 'running' },
    { id: 'c', cardId: 'job-1', status: 'running' },
    { id: 'd', cardId: null, status: 'running' },
    { id: 'e', cardId: 'job-2', status: 'completed' },
  ];
  const index = running(list);
  expect(index.get('job-1')?.id).toBe('b');
  expect(index.has('job-2')).toBe(false);
  expect([...index.keys()]).toEqual(['job-1']);
  expect(cardIndex<Item>()(list).get('job-2')?.id).toBe('e');
});

it('builds once per list and again for a changed list', () => {
  const list: Item[] = [{ id: 'a', cardId: 'job-1', status: 'running' }];
  expect(running(list)).toBe(running(list));
  const next = [...list, { id: 'b', cardId: 'job-2', status: 'running' }];
  expect(running(next)).not.toBe(running(list));
  expect(running(next).get('job-2')?.id).toBe('b');
});
