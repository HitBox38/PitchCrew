import { adapters } from '@pitchcrew/adapters';
import type { Role, Run } from '@pitchcrew/core';
import { RuntimeTimeoutError } from '@pitchcrew/core/run-limits';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it('revokes the run capability when the runtime stops at its run limit', async () => {
  const { daemon } = await setup(false);
  const service = daemon.service;
  const role = service.board.get<Role>('role', 'scout');
  let token = '';
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    token = context.mcp.env.PITCHCREW_RUN_TOKEN;
    // A live capability works until the runtime stops.
    await service.agentCall(token, 'execution_access', {});
    throw new RuntimeTimeoutError();
  });
  const run = await service.sendChat(role.id, { content: 'Fictional long task' });
  await expect.poll(() => service.board.get<Run>('run', run.id).status).toBe('failed');
  expect(service.board.get<Run>('run', run.id).message).toBe(
    'Pitchcrew stopped the runtime after its 30-minute limit.',
  );
  await expect(service.agentCall(token, 'execution_access', {})).rejects.toThrow(
    'Run capability is invalid or expired.',
  );
});
