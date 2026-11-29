import { afterEach, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { claudeCode } from '../src/claude-code/index.ts';
import { codex } from '../src/codex/index.ts';
import { withRuntimeExecutables } from '../src/process/executable.ts';
import { runtimeUsageLimit } from '../src/process/usage-limit.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

afterEach(cleanup);
it.each([
  ['2026-11-29T21:36:00Z', 'Dec 2, 12am (Asia/Jerusalem)', '2026-12-01T22:00:00.000Z'],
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
    for (const exit of [1, 0]) {
      const event =
        runtime === 'claude-code'
          ? { type: 'result', is_error: true, result: "You've hit your weekly limit" }
          : {
              type: 'turn.failed',
              error: { message: 'You have hit your usage limit', code: 'usage_limit_reached' },
            };
      await writeFile(
        script,
        `process.stdin.resume(); process.stdout.write(${JSON.stringify(JSON.stringify(event))}); process.exit(${exit});`,
      );
      for (const chat of [false, true])
        await expect(
          withRuntimeExecutables({ [runtime]: shim }, () =>
            chat ? adapter.chat({ ...context, messages: [] }) : adapter.run(context),
          ),
        ).rejects.toMatchObject({
          code: 'PITCHCREW_RUNTIME_LIMIT',
          limit: { runtime, resetAt: null },
        });
    }
  },
);
