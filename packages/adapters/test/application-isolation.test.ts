import { expect, it } from 'vitest';
import { adapters } from '../src/index.ts';

// Each entry needs an audited launch contract (ADR 0001). Grok Build 1.0.104 still discovers user
// skills in ~/.agents/skills and agents in ~/.claude/agents under the adapter's scoped home and
// environment (`grok inspect`), so it stays out until that is closed and re-audited.
it('limits application isolation to audited runtimes', () => {
  expect(
    Object.values(adapters)
      .filter((adapter) => adapter.applicationIsolation)
      .map((adapter) => adapter.id)
      .sort(),
  ).toEqual(['antigravity-cli', 'claude-code', 'codex', 'demo', 'opencode']);
});
