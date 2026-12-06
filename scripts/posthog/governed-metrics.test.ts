import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('CLI defaults dry-run and rejects credential-like unknown arguments without printing them', () => {
  const result = spawnSync(process.execPath, ['scripts/posthog/governed-metrics.ts'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).network, 'none');
  const privateValue = 'fictional_private_admin_key';
  const invalid = spawnSync(
    process.execPath,
    ['scripts/posthog/governed-metrics.ts', '--token', privateValue],
    { encoding: 'utf8' },
  );
  assert.equal(invalid.status, 1);
  assert.ok(!(invalid.stdout + invalid.stderr).includes(privateValue));
});
