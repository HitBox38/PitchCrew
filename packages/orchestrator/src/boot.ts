import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import type { DaemonBootPhase } from '@pitchcrew/core/desktop-startup';
import metadata from '../../../package.json' with { type: 'json' };
import { loopbackRequestProblem } from './http/loopback.ts';

/**
 * The daemon's loopback listener while it loads and opens the board. It answers health with the
 * current boot phase, refuses every other API call and serves a data-free page that refreshes,
 * until Fastify adopts the same server with `serve`.
 */
export const createDaemonBoot = (port: number, service: boolean, log: (line: string) => void) => {
  const started = performance.now();
  let phase: DaemonBootPhase = { id: 'loading' };
  let cancelled = false;
  const boot: RequestListener = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const problem = loopbackRequestProblem(req.headers, port);
    if (problem) return send(res, 403, { error: problem });
    const path = (req.url ?? '/').split('?')[0]!;
    if (req.method === 'GET' && path === '/api/health')
      return send(res, 200, {
        app: 'pitchcrew',
        version: metadata.version,
        service,
        pid: process.pid,
        ready: false,
        phase,
      });
    if (path.startsWith('/api/')) {
      res.setHeader('Retry-After', '1');
      return send(res, 503, { error: 'Pitchcrew is starting.' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return send(res, 503, { error: 'Pitchcrew is starting.' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(startingPage);
  };
  const server = createServer(boot);
  // Fastify's default for its own servers; the boot server becomes Fastify's server.
  server.keepAliveTimeout = 72_000;
  const elapsed = () => Math.round(performance.now() - started);
  return {
    server,
    /** Progress runs from 0 to 1 and only rises within a phase; health reports the latest. */
    phase: (id: string, extra: Omit<DaemonBootPhase, 'id'> = {}) => {
      if (id === phase.id && (extra.progress ?? 0) < (phase.progress ?? 0)) return;
      if (id !== phase.id)
        log(
          `Startup ${phase.id} finished after ${elapsed()} ms${phase.detail ? ` (${phase.detail})` : ''}; ${id} started.`,
        );
      phase = { id, ...extra };
    },
    current: () => phase,
    /** A stop arrived: initialization stops at its next check and closes what it opened. */
    cancel: () => {
      cancelled = true;
    },
    cancelled: () => cancelled,
    serve: (handler: RequestListener) => {
      server.off('request', boot);
      server.on('request', handler);
    },
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      }),
    close: () => {
      if (server.listening) server.close();
      server.closeAllConnections();
    },
  };
};

export type DaemonBoot = ReturnType<typeof createDaemonBoot>;

/** Failed starts whose board could not be closed: the caller keeps its data folder lock until exit. */
const boardsLeftOpen = new WeakSet<Error>();
export const markBoardOpen = (error: Error) => {
  boardsLeftOpen.add(error);
  return error;
};
export const boardLeftOpen = (error: unknown) =>
  error instanceof Error && boardsLeftOpen.has(error);

const send = (res: ServerResponse, status: number, body: object) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

const startingPage =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>Pitchcrew</title></head><body><p>Pitchcrew is starting…</p></body></html>';
