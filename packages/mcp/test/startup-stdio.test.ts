import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { defaultCapabilities, type Role, type Run } from '@pitchcrew/core';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, setup } from '../../orchestrator/test/helpers/daemon.ts';

afterEach(cleanup);

it('starts three scoped MCP servers concurrently with one gateway read each', async () => {
  const { daemon } = await setup();
  const { board, capabilities } = daemon.service;
  const agentCall = vi.spyOn(daemon.service, 'agentCall');
  const clients: Client[] = [];
  const cases = [
    {
      roleId: 'scout',
      permissions: { discoverJobs: true },
      tool: 'pitchcrew_import_job_link',
    },
    {
      roleId: 'writer',
      permissions: { ...defaultCapabilities, computerUse: true },
      tool: 'pitchcrew_computer_inspect',
    },
    {
      roleId: 'reviewer',
      permissions: { ...defaultCapabilities, reviewPipeline: true, github: true },
      tool: 'pitchcrew_read_pipeline',
    },
  ] as const;
  try {
    const results = await Promise.allSettled(
      cases.map(async ({ roleId, permissions, tool }) => {
        const role = board.get<Role>('role', roleId);
        // Exercise a persisted role that predates the current settings schema.
        board.record(
          'role',
          { ...role, capabilities: permissions as Role['capabilities'] },
          'user',
          'Fixture permissions',
        );
        const run: Run = {
          id: `stdio-${roleId}`,
          roleId,
          cardId: null,
          runtime: 'demo',
          status: 'running',
          mode: 'chat',
          message: 'Fixture run',
          startedAt: new Date().toISOString(),
          finishedAt: null,
        };
        board.record('run', run, roleId, 'Fixture');
        capabilities.set(run.id, { runId: run.id, roleId, cardId: null });
        const client = new Client({ name: 'startup-contract', version: '1.0.0' });
        clients.push(client);
        await client.connect(
          new StdioClientTransport({
            command: 'bun',
            args: [
              '--no-env-file',
              '--no-install',
              `--config=${fileURLToPath(new URL('../../../bunfig.toml', import.meta.url))}`,
              fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
            ],
            env: { PITCHCREW_DAEMON_URL: daemon.url, PITCHCREW_RUN_TOKEN: run.id },
            stderr: 'pipe',
          }),
          { timeout: 30_000 },
        );
        const { tools } = await client.listTools();
        expect(tools.filter(({ name }) => cases.some((entry) => entry.tool === name))).toEqual([
          expect.objectContaining({ name: tool }),
        ]);
        expect(tools.some(({ name }) => name === 'github_get_profile')).toBe(roleId === 'reviewer');
        return agentCall.mock.calls
          .filter(([token]) => token === run.id)
          .map(([, action]) => action);
      }),
    );
    expect(results).toEqual(
      cases.map(() => ({ status: 'fulfilled', value: ['execution_access'] })),
    );
  } finally {
    await Promise.all(clients.map((client) => client.close()));
  }
}, 45_000);
