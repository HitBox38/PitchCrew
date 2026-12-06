import { expect, it } from 'vitest';
import { nextConversationAnnouncement } from '../announcement.ts';

const scout = { id: 'run-scout', name: 'Scout' };
const source = {
  thread: 'first',
  running: [scout],
  asking: [],
  runs: [{ ...scout, status: 'running' }],
};

it('does not announce a historical failure on mount or when changing threads', () => {
  const saved = { ...source, running: [], runs: [{ ...scout, status: 'failed' }] };
  const first = nextConversationAnnouncement(undefined, saved);
  expect(first.text).toBe('');
  const working = nextConversationAnnouncement(undefined, source);
  expect(nextConversationAnnouncement(working, { ...saved, thread: 'second' }).text).toBe('');
});

it('announces an observed failure without claiming the conversation finished normally', () => {
  const working = nextConversationAnnouncement(undefined, source);
  const failed = nextConversationAnnouncement(working, {
    ...source,
    running: [],
    runs: [{ ...scout, status: 'failed' }],
  });
  expect(failed.text).toBe("Scout's turn failed.");
  expect(nextConversationAnnouncement(failed, { ...source, running: [] })).toBe(failed);
});

it('keeps the same announcement across token updates and reordered parallel runs', () => {
  const coach = { id: 'run-coach', name: 'Career Coach' };
  const parallel = { ...source, running: [scout, coach] };
  const working = nextConversationAnnouncement(undefined, parallel);
  const updated = {
    ...parallel,
    running: [coach, scout],
    runs: [{ ...scout, status: 'running', commentary: 'A new public update' }],
  };
  expect(nextConversationAnnouncement(working, updated)).toBe(working);
});
