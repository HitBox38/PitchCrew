import { adapters } from '@pitchcrew/adapters';
import { defaultCapabilities, type ComputerApproval, type Role, type Run } from '@pitchcrew/core';
import { runtimeTimeLimit } from '@pitchcrew/core/run-limits';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { runCliText } from '../../adapters/src/process.ts';
import { cleanup, setup } from './helpers/daemon.ts';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

it('explains why an unanswered browser approval expired at the runtime deadline', async () => {
  const perform = vi.fn();
  const { daemon } = await setup(false, {
    browserLaunch: async () => ({
      snapshot: async () => ({
        url: 'https://example.com',
        title: 'Fixture',
        text: 'Application form',
        screenshot: '',
        digest: 'fixture-page',
      }),
      perform,
      close: async () => {},
    }),
  });
  const service = daemon.service;
  const role = service.board.get<Role>('role', 'scout');
  service.board.record(
    'role',
    { ...role, capabilities: { ...defaultCapabilities, ...role.capabilities, computerUse: true } },
    'user',
    'Enable fixture browser use',
  );

  let onStarted!: (token: string) => void;
  const started = new Promise<string>((resolve) => {
    onStarted = resolve;
  });
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(),
      exitCode: null,
      signalCode: null,
    });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
    const output = runCliText(process.execPath, [], context, 'Fixture', () => null);
    onStarted(context.mcp.env.PITCHCREW_RUN_TOKEN);
    return { reply: await output };
  });
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const run = await service.sendChat(role.id, {
    content: 'Prepare the fictional form',
  });
  const token = await started;
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  const { approval } = (await service.agentCall(token, 'computer_request', {
    input: { kind: 'click', selector: '#continue' },
    reason: 'Continue the fictional form',
  })) as { approval: ComputerApproval };
  const savedApproval = () => service.board.get<ComputerApproval>('computer_approval', approval.id);
  await vi.advanceTimersByTimeAsync(runtimeTimeLimit - 3 * 60_000 - 1);
  expect(savedApproval().status).toBe('pending');
  expect(service.board.get<Run>('run', run.id).status).toBe('running');

  await vi.advanceTimersByTimeAsync(2001);
  expect(service.board.get<Run>('run', run.id)).toMatchObject({
    status: 'failed',
    message: 'Pitchcrew stopped the runtime after its 30-minute limit.',
  });
  expect(savedApproval()).toMatchObject({
    status: 'rejected',
    error: 'Browser approval expired when the run reached its 30-minute limit.',
  });
  expect(perform).not.toHaveBeenCalled();
});
