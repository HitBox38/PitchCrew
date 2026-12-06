import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReportBindings } from './scheduled-reports.ts';
import manifest from '../../posthog/scheduled-reports/reports.json' with { type: 'json' };
import { planScheduledReports, publicReportPlan } from './scheduled-reports.ts';
const bindings = (): ReportBindings => {
  return {
    projectId: 295060,
    featuresReady: true,
    user: { email: 'fixture@example.com', is_email_verified: true },
    schedule: {
      confirmed: true,
      recurrenceVerified: true,
      weekday: 'sunday',
      timeZone: 'UTC',
      startDate: '2026-10-18T09:00:00+03:00',
    },
    existingSubscriptionsComplete: true,
    existingSubscriptions: [],
    subscriptionLimit: 5,
    reports: Object.fromEntries(
      manifest.reports.map((report, index) => [
        report.key,
        {
          dashboardId: 100 + index,
          periodDays: 7,
          filterTestAccounts: true,
          coverageReviewed: true,
          tiles: [{ insightId: 200 + index, onDashboard: true, reviewed: true, status: 'ready' }],
        },
      ]),
    ),
  };
};

const now = new Date('2026-10-12T00:00:00Z');

test('prepares five weekly dashboard snapshots without immediate messages, AI or private stdout', () => {
  const plan = planScheduledReports(manifest, bindings(), now);
  assert.equal(plan.operations.length, 5);
  for (const operation of plan.operations) {
    assert.equal(operation.payload!.send_test_now, false);
    assert.equal(operation.payload!.summary_enabled, false);
    assert.equal(operation.payload!.target_type, 'email');
    assert.equal(operation.payload!.frequency, 'weekly');
    assert.equal(operation.payload!.interval, 1);
    assert.equal('next_delivery_date' in operation.payload!, false);
    assert.equal('timeZone' in operation.payload!, false);
  }
  assert.equal(JSON.stringify(publicReportPlan(plan)).includes('fixture@example.com'), false);
});

test('CLI writes private payload exclusively and never prints recipient, including on failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-report-test-'));
  try {
    const inputPath = join(directory, 'bindings.json');
    const outputPath = join(directory, 'plan.json');
    const input = bindings();
    input.schedule.startDate = '2099-01-04T06:00:00Z';
    // Choose the confirmed weekday without depending on the machine clock.
    let date = new Date(input.schedule.startDate);
    while (
      new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(date) !==
      'Sunday'
    )
      date = new Date(date.getTime() + 86400_000);
    input.schedule.startDate = date.toISOString().replace('.000Z', 'Z');
    await writeFile(inputPath, JSON.stringify(input), { mode: 0o600 });
    const command = new URL('./scheduled-reports.ts', import.meta.url);
    const run = () =>
      spawnSync(process.execPath, [fileURLToPath(command), inputPath, outputPath], {
        encoding: 'utf8',
      });
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes(input.user.email), false);
    const file = JSON.parse(await readFile(outputPath, 'utf8'));
    assert.equal(file.operations[0].payload.target_value, input.user.email);
    if (process.platform !== 'win32') assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
    const original = await readFile(outputPath, 'utf8');
    const retry = run();
    assert.equal(retry.status, 1);
    assert.equal(retry.stderr.includes(input.user.email), false);
    assert.equal(await readFile(outputPath, 'utf8'), original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
