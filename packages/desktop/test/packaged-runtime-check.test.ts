import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { waitForOwnDaemon } from '../../../scripts/packaged-runtime-check.ts';

test('talks only to the daemon it started and fails when that daemon exits first', async () => {
  let pid: number | undefined;
  const server = createServer((_req, res) => res.end(JSON.stringify({ pid, ready: true })));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  await once(child, 'spawn');
  try {
    pid = process.pid;
    await expect(waitForOwnDaemon(url, child)).rejects.toThrow('Another process answers');
    pid = child.pid;
    await expect(waitForOwnDaemon(url, child)).resolves.toBeUndefined();
  } finally {
    child.kill();
    await once(child, 'exit');
    server.close();
  }
  await expect(waitForOwnDaemon(url, child)).rejects.toThrow('exited before it was ready');
});
