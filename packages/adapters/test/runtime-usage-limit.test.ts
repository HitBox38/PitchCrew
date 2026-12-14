import { afterEach, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { claudeCode } from '../src/claude-code/index.ts';
import { codex } from '../src/codex/index.ts';
import { withRuntimeExecutables } from '../src/process/executable.ts';
import { restoreUsageLimit, runtimeUsageLimit } from '../src/process/usage-limit.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

afterEach(cleanup);
it('drops the legacy Codex hold when its diagnostic names a reset that already passed', () => {
  const detail =
    "You've hit your usage limit. Try again at Dec 10th, 2026 12:15 PM. Reset time unavailable.";
  expect(
    restoreUsageLimit(
      { runtime: 'codex', detail, resetAt: null },
      new Date(2026, 11, 14).getTime(),
    ),
  ).toBeUndefined();
});
it.each([
  ['Dec 10th, 2026 12:15 PM', new Date(2026, 11, 10, 12, 15)],
  ['December 1st, 2026 12:00 AM', new Date(2026, 11, 1)],
  ['Dec 2nd, 2026 1:05 PM', new Date(2026, 11, 2, 13, 5)],
  ['Dec 3rd, 2026 9:30 AM', new Date(2026, 11, 3, 9, 30)],
] as const)('reads the Codex local reset date %s', (reset, expected) => {
  expect(
    runtimeUsageLimit(
      'codex',
      `You've hit your usage limit. Try again at ${reset}.`,
      new Date(2026, 10, 30).getTime(),
    )?.limit.resetAt,
  ).toBe(expected.toISOString());
});
it.each(['Feb 30th, 2027 12:15 PM', 'Dec 10th, 2026 13:00 AM', 'Dec 10th, 2026 1:60 PM'])(
  'retains an unknown hold for an invalid Codex reset %s',
  (reset) =>
    expect(
      runtimeUsageLimit('codex', `usage_limit_reached; try again at ${reset}`, 0)?.limit.resetAt,
    ).toBeNull(),
);
it.each([
  ['2026-12-31T12:00:00Z', 'Jan 2, 12am (Asia/Jerusalem)', '2027-01-01T22:00:00.000Z'],
  ['2026-06-01T12:00:00Z', 'Jun 2, 3:30pm (Asia/Jerusalem)', '2026-06-02T12:30:00.000Z'],
])('parses reset in the provider timezone (%s)', (now, reset, expected) => {
  expect(
    runtimeUsageLimit(
      'claude-code',
      `You've hit your weekly limit ? resets ${reset}`,
      Date.parse(now),
    )?.limit.resetAt,
  ).toBe(expected);
});
it('holds unknown deadlines without inventing a retry time and ignores ordinary failures', () => {
  expect(runtimeUsageLimit('codex', 'usage_limit_reached')?.limit.resetAt).toBeNull();
  expect(runtimeUsageLimit('claude-code', 'Provider unavailable')).toBeNull();
});
it.each(['Free usage limit reached.', 'You have exceeded your usage limit.'])(
  'recognizes explicit quota exhaustion in prose (%s)',
  (message) => expect(runtimeUsageLimit('codex', message)?.limit.resetAt).toBeNull(),
);
it.each(['claude-code', 'codex'] as const)(
  'rejects %s stream failures for workflows and chat, including exit zero',
  async (runtime) => {
    const context = await contextFor('kiro-cli');
    context.role.runtime = runtime;
    const folder = join(context.directory, 'node_modules', 'fixture');
    await mkdir(folder, { recursive: true });
    const script = join(folder, 'cli.js');
    const shim = join(context.directory, 'fixture.cmd');
    await writeFile(shim, '"%dp0%/node_modules/fixture/cli.js" %*');
    const adapter = runtime === 'claude-code' ? claudeCode : codex;
    const reset = Math.floor(Date.now() / 1000) + 3600;
    for (const { exit, stderr, warning } of [
      { exit: 1, stderr: '' },
      { exit: 0, stderr: '' },
      { exit: 1, stderr: `You've hit your weekly limit; resets ${reset}` },
      { exit: 1, stderr: `Approaching your usage limit; resets ${reset}`, warning: true },
    ]) {
      const reason = warning ? 'Authentication failed.' : 'Provider request failed.';
      const event = stderr
        ? runtime === 'claude-code'
          ? { type: 'result', is_error: true, result: reason }
          : { type: 'turn.failed', error: { message: reason } }
        : runtime === 'claude-code'
          ? { type: 'result', is_error: true, result: "You've hit your weekly limit" }
          : {
              type: 'turn.failed',
              error: {
                message: 'You have hit your usage limit',
                code: 'usage_limit_reached',
                resets_at: reset,
              },
            };
      await writeFile(
        script,
        `process.stdin.resume(); process.stderr.write(${JSON.stringify(stderr)}); process.stdout.write(${JSON.stringify(JSON.stringify(event))}); process.exit(${exit});`,
      );
      for (const chat of [false, true])
        await expect(
          withRuntimeExecutables({ [runtime]: shim }, () =>
            chat ? adapter.chat({ ...context, messages: [] }) : adapter.run(context),
          ),
        ).rejects.toMatchObject(
          warning
            ? { code: 'PITCHCREW_RUNTIME_EXIT', message: expect.stringContaining(reason) }
            : {
                code: 'PITCHCREW_RUNTIME_LIMIT',
                limit: {
                  runtime,
                  resetAt:
                    runtime === 'codex' || stderr ? new Date(reset * 1000).toISOString() : null,
                },
              },
        );
    }
  },
);

it.each([
  ['2026-11-29T14:00:00Z', '3pm (Europe/London)', '2026-11-29T15:00:00.000Z'],
  ['2026-11-29T16:00:00Z', '3pm (Europe/London)', '2026-11-30T15:00:00.000Z'],
  ['2026-06-01T12:00:00Z', '3:30pm (Europe/London)', '2026-06-01T14:30:00.000Z'],
  ['2026-12-31T23:30:00Z', '12am (Europe/London)', '2027-01-01T00:00:00.000Z'],
  ['2026-03-28T16:00:00Z', '3pm (Europe/London)', '2026-03-29T14:00:00.000Z'],
])('parses the next short-window reset (%s)', (now, reset, expected) => {
  expect(
    runtimeUsageLimit('claude-code', `You've hit your limit; resets ${reset}`, Date.parse(now))
      ?.limit.resetAt,
  ).toBe(expected);
});
it.each(['resets 1796220000', 'reset_at: 1796220000000'])('parses epoch reset %s', (suffix) => {
  expect(
    runtimeUsageLimit('codex', `usage_limit_reached; ${suffix}`, Date.parse('2026-11-29T12:00:00Z'))
      ?.limit.resetAt,
  ).toBe(new Date(1796220000000).toISOString());
});
it('does not turn a transient per-minute rate limit into an account quota hold', () => {
  expect(
    runtimeUsageLimit('codex', 'rate_limit_exceeded: too many requests per minute'),
  ).toBeNull();
});
it.each(['resets 3pm (Unknown/Zone)'])(
  'keeps malformed reset %s explicitly recoverable',
  (reset) => {
    expect(
      runtimeUsageLimit('claude-code', `You've hit your limit; ${reset}`)?.limit.resetAt,
    ).toBeNull();
  },
);
