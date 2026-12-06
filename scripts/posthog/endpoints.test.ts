import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { endpointCommand } from './endpoints.ts';

const variable = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Pitchcrew lookback days',
  code_name: 'pitchcrew_lookback_days',
  type: 'Number',
  default_value: 7,
};
const snapshot = () => ({
  project_id: 295060,
  complete: true,
  results: [],
  variable,
  catalog: 'proposed',
});

test('CLI accepts only documented plans, rejects duplicates and never accesses credentials', () => {
  assert.equal(
    endpointCommand(['run-plan', 'action_mix', '--days', '1']).tool_input.variables
      .pitchcrew_lookback_days,
    1,
  );
  assert.equal(
    endpointCommand(['plan', 'action_mix', 'fixture'], () => snapshot()).action,
    'create',
  );
  for (const args of [
    [],
    ['apply'],
    ['run-plan', 'action_mix', '--days'],
    ['run-plan', 'action_mix', '--days', '7', '--days', '8'],
    ['run-plan', 'action_mix', '--token', 'secret'],
    ['list', 'extra'],
  ])
    assert.throws(() => endpointCommand(args));
  const result = spawnSync(
    process.execPath,
    ['scripts/posthog/endpoints.ts', 'run-plan', 'run_health'],
    {
      cwd: new URL('../..', import.meta.url),
      encoding: 'utf8',
      env: { ...process.env, POSTHOG_PERSONAL_API_KEY: 'fictional-do-not-print' },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).tool, 'endpoint-run');
  assert.doesNotMatch(result.stdout + result.stderr, /fictional-do-not-print/);
});
