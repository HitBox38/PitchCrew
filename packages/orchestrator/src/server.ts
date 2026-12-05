import { registerRuntimeMaintenanceRoutes } from './http/routes/runtime-maintenance.ts';
import { registerRuntimeSetupRoutes } from './http/routes/runtime-setup.ts';
import { registerRuntimeConnectionRoutes } from './http/routes/runtime-connections.ts';
import { registerRuntimeModelPreferenceRoutes } from './http/routes/runtime-model-preferences.ts';
import { registerSnapshot } from './http/snapshot.ts';
import { registerExternalMcpRoutes } from './http/routes/external-mcp.ts';
import { registerRemoteMcpRoutes } from './http/routes/remote-mcp.ts';
import { RemoteMcpAccess } from './remote-mcp/index.ts';
import { failureCategory } from '@pitchcrew/core/operational-logs';
import { recordOperationalLog } from './telemetry/logs.ts';
import { httpFailureOperation, httpLogCorrelation } from './telemetry/http.ts';
import type { BrowserDriver } from '@pitchcrew/mcp/computer';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import type { RequestListener, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { registerJsonBody } from './http/body.ts';
import { registerAnalyticsRoutes, type AnalyticsConfig } from './http/analytics.ts';
import { registerChatStream } from './http/chat-stream.ts';
import { registerAgentRoutes } from './http/routes/agent.ts';
import { registerQualityRoutes } from './http/routes/quality.ts';
import { registerDetectorRoutes } from './http/routes/detectors.ts';
import { registerApprovalsRoutes } from './http/routes/approvals.ts';
import { registerBrowserRoutes } from './http/routes/browser.ts';
import { registerBoardRoutes } from './http/routes/board.ts';
import { registerConnectorsRoutes } from './http/routes/connectors.ts';
import { registerCrewRoutes } from './http/routes/crew.ts';
import { registerSkillsRoutes } from './http/routes/skills.ts';
import { registerProfileSourcesRoutes } from './http/routes/profile-sources.ts';
import { registerJobSourcesRoutes } from './http/routes/job-sources.ts';
import { registerSessionSecurity } from './http/security.ts';
import { registerRoutinesRoutes } from './http/routes/routines.ts';
import { registerTrackingRoutes } from './http/routes/tracking.ts';
import { registerLearningRoutes } from './http/routes/learning.ts';
import { registerOnboardingRoutes } from './http/routes/onboarding.ts';
import { registerPacketRulesRoutes } from './http/routes/packet-rules.ts';
import { registerUi } from './http/ui.ts';
import { registerBackgroundServiceRoutes } from './http/routes/background-service.ts';
import { registerStorageNoticeRoutes } from './http/routes/storage-notice.ts';
import {
  backupRetentionMs,
  compactedDetail,
  prepareBoard,
  retainMigrationBackup,
  type PrepareBoardOptions,
  type PreparedBoard,
} from '@pitchcrew/board';
import { acquireBoardLease } from './background/board-lease.ts';
import { readAppBuild } from './app-updates/build.ts';
import { CrewService, ensureDirectory } from './service.ts';
import { markBoardOpened } from './install-layout.ts';
import { acquireDaemonLock, type LockChecks } from './background/lock.ts';
import { boardLeftOpen, markBoardOpen, type DaemonBoot } from './boot.ts';
import metadata from '../../../package.json' with { type: 'json' };
import type { BackgroundServiceStatus } from '@pitchcrew/core';
import type { AppUpdateOptions } from './app-updates/index.ts';
import { registerAppUpdateRoutes } from './http/routes/app-updates.ts';
import { registerTelemetryRoutes } from './http/routes/telemetry.ts';
import { createTelemetryBuffer } from './telemetry/buffer.ts';
import { sanitizeBackendObservation } from './telemetry/sanitize.ts';

export interface DaemonOptions {
  /** Isolated browser driver factory for local integration tests. */
  browserLaunch?: (profile?: string) => Promise<BrowserDriver>;
  directory: string;
  port: number;
  dev?: boolean;
  /** Override UI serving independently of development-only runtimes; false serves APIs only. */
  ui?: 'dev' | 'built' | false;
  /**
   * Development UI dependency cache lifecycle. The default keeps one cache per data folder (the
   * daemon lock makes it exclusive); tests use `temporary`, removed when the daemon closes.
   */
  uiCache?: 'persistent' | 'temporary';
  seedSkills?: boolean;
  /** Started by the installed background service. */
  service?: boolean;
  /** Reads the OS background service; tests replace it so no service manager is called. */
  backgroundService?: () => Promise<BackgroundServiceStatus>;
  /** Installs the OS service; tests replace it so no build or service manager is called. */
  backgroundServiceInstall?: () => Promise<BackgroundServiceStatus>;
  lockChecks?: LockChecks;
  /** Public PostHog configuration; omitted in tests and unconfigured installations. */
  analytics?: AnalyticsConfig | null;
  /** CLI configures public release checks; direct construction stays offline by default. */
  updates?: AppUpdateOptions;
  /** Public runtime release checks; direct construction remains offline. */
  runtimeUpdateChecks?: boolean;
  /** Explicit opt-in to local CLI account metadata probes for direct construction. */
  runtimeAuthenticationChecks?: boolean;
  /** The data folder lock the caller already holds; the daemon releases it when it closes. */
  lock?: Awaited<ReturnType<typeof acquireDaemonLock>>;
  /** The early listener the command-line daemon already bound; Fastify adopts it once ready. */
  boot?: DaemonBoot;
  /** Test-only gates and file faults for the board migration. */
  boardMigration?: Pick<PrepareBoardOptions, 'step' | 'files'>;
}

export const createDaemon = async (options: DaemonOptions) => {
  // The command-line daemon owns its lock from before it listens; it releases it on failure.
  if (options.lock) return startDaemon(options, options.lock.release);
  await ensureDirectory(options.directory);
  // Claim the data folder before opening the board, so a second daemon cannot recover its runs.
  const lock = await acquireDaemonLock(
    options.directory,
    { port: options.port, service: options.service ?? false },
    options.lockChecks,
  );
  try {
    return await startDaemon(options, lock.release);
  } catch (error) {
    if (!boardLeftOpen(error)) await lock.release();
    throw error;
  }
};

/** The startup line for a migration's outcome; nothing for a board that needed none. */
const preparedDetail = (prepared: PreparedBoard) => {
  if (prepared.kind === 'migrated')
    return compactedDetail({
      ...prepared,
      keptUntil: new Date(Date.now() + backupRetentionMs).toISOString(),
    });
  if (prepared.kind === 'skipped')
    return `Storage update skipped: ${prepared.reason}. Pitchcrew will retry ${prepared.retry === 'next-launch' ? 'at the next launch' : 'after the next update'}.`;
};

const startDaemon = async (options: DaemonOptions, releaseLock: () => Promise<void>) => {
  const url = `http://127.0.0.1:${options.port}`;
  const diagnostics = createTelemetryBuffer(sanitizeBackendObservation, !!options.analytics);
  const funnelUsage = createTelemetryBuffer(
    (event) =>
      event === 'workflow_started' || event === 'packet_exported'
        ? { observed_at_ms: Date.now() }
        : null,
    !!options.analytics,
  );
  const boot = options.boot;
  boot?.phase('board');
  // Loading the server module and opening the board both block; give health a turn between them.
  if (boot) await new Promise((resolve) => setTimeout(() => setImmediate(resolve), 0));
  if (boot?.cancelled()) throw new Error('Pitchcrew is stopping.');
  // Held from before any board file is read until the board closes; a reclaimed JSON lock
  // cannot pass it. The service waits for the other process, an interactive start refuses.
  const lease = await acquireBoardLease(options.directory, {
    wait: options.service ?? false,
    waiting: () => boot?.phase('board', { detail: 'Waiting for another Pitchcrew process' }),
    cancelled: () => boot?.cancelled() ?? false,
  });
  let service: CrewService;
  let detail: string | undefined;
  try {
    markBoardOpened();
    const prepared = await prepareBoard(options.directory, {
      build: async () => {
        const build = await readAppBuild();
        return build.commit ?? build.version;
      },
      report: (detail, progress) => boot?.phase('migration', { detail, progress }),
      log: (line) => console.log(line),
      cancelled: () => boot?.cancelled() ?? false,
      ...options.boardMigration,
    });
    detail = preparedDetail(prepared);
    if (detail) {
      console.log(detail);
      boot?.phase('migration', { detail, progress: 1 });
    }
    if (boot?.cancelled()) throw new Error('Pitchcrew is stopping.');
    service = new CrewService(
      options.directory,
      url,
      fileURLToPath(
        new URL(
          process.env.PITCHCREW_BUNDLE ? './mcp.js' : '../../mcp/src/cli.ts',
          import.meta.url,
        ),
      ),
      options.dev ?? false,
      options.browserLaunch,
      diagnostics,
      options.analytics ? funnelUsage : undefined,
      // Only a fresh install creates the board; any other missing or empty board was lost.
      { existing: prepared.kind !== 'fresh' },
    );
  } catch (error) {
    // Nothing holds the board: preparation closes its handles and a failed construction its board.
    lease.release();
    throw error;
  }
  let served = false;
  let boardClosed = false;
  let closeApp = async () => {};
  let stopRemoteMcp = async () => {};
  /**
   * The lease goes once the crew closed the board, even when HTTP or remote cleanup failed; that
   * error is still reported, and a retry repeats only the cleanup. A crew that cannot close may
   * still own the board and its runs, so the lease stays held until this process exits. A
   * finished shutdown is shared by later calls.
   */
  let closing: Promise<void> | undefined;
  const closeBoard = async () => {
    if (boardClosed) return;
    await service.close();
    boardClosed = true;
    lease.release();
  };
  // Each step runs even when an earlier one failed; the first failure is reported.
  const shutdown = () =>
    (closing ??= (async () => {
      const errors: unknown[] = [];
      for (const step of [closeApp, stopRemoteMcp, closeBoard])
        await step().catch((error: unknown) => errors.push(error));
      if (errors.length) throw errors[0];
    })().catch((error: unknown) => {
      closing = undefined;
      throw error;
    }));
  try {
    service.runtimeMaintenance.enabled = options.runtimeUpdateChecks ?? false;
    service.runtimeMaintenance.authenticationEnabled = options.runtimeAuthenticationChecks ?? false;
    const remoteMcp = new RemoteMcpAccess(options.directory, service.externalCall);
    stopRemoteMcp = async () => {
      await remoteMcp.stop();
    };
    let handler: RequestListener | undefined;
    const app = Fastify({
      bodyLimit: 1024 * 1024,
      forceCloseConnections: true,
      // Fastify attaches nothing to a factory server, so the boot listener keeps answering health
      // until `serve` hands requests to Fastify.
      ...(boot && {
        serverFactory: (fastifyHandler: RequestListener) => {
          handler = fastifyHandler;
          return boot.server;
        },
      }),
    });
    closeApp = async () => {
      await app.close();
    };
    const http = app.server;
    const sessions = new Set<string>();
    const chatStreams = new Set<ServerResponse>();
    const seedSkills = options.seedSkills ?? true;
    const afterReady = () => {
      // Its integrity and stored-data checks yield between batches while the app serves.
      void retainMigrationBackup(options.directory, service.board, Date.now(), (line) =>
        console.log(line),
      ).catch((error: unknown) =>
        console.log(
          `Could not check the pre-migration board: ${error instanceof Error ? error.message : error}`,
        ),
      );
      // The bundled defaults are ready. Missing public sources can take multiple network requests.
      if (seedSkills) void service.seedStarterSkills().catch(() => {});
      // Work starts after the first runtime check. Account probes can take seconds and are not
      // required to render the workspace or start the scheduler; every launch still joins the
      // same authentication request through guard(), and close() aborts and drains these probes.
      void service.checkRuntimesAfterStartup().finally(() => {
        service.startScheduler();
        void service.runtimeMaintenance.initializeAuthentication().catch(() => {});
      });
    };
    if (!boot) http.once('listening', afterReady);
    app.addHook('preClose', async () => {
      // Node listen() does not set Fastify's listening flag, so its forced cleanup is skipped.
      // Stop accepting first, then close HTTP connections; Vite closes upgraded HMR sockets. Until
      // Fastify serves, the boot listener belongs to startup, which reports a failure on it.
      if (served || !boot) {
        http.close();
        http.closeAllConnections();
      }
      for (const stream of chatStreams) stream.destroy();
      diagnostics.clear();
      funnelUsage.clear();
    });
    app.setErrorHandler((error, req, res) => {
      if (res.raw.headersSent) return;
      const statusCode =
        error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : undefined;
      const status =
        typeof statusCode === 'number' &&
        Number.isInteger(statusCode) &&
        statusCode >= 400 &&
        statusCode <= 599
          ? statusCode
          : 400;
      recordOperationalLog(diagnostics, {
        code: 'http_request_failed',
        area: 'http',
        http_status: status,
        failure_category: failureCategory(error),
        operation: httpFailureOperation(req.method, req.routeOptions.url),
        ...httpLogCorrelation(req),
      });
      return res
        .status(status)
        .send({ error: error instanceof Error ? error.message : 'Request failed.' });
    });
    // The migration result stays on every later phase so a launcher polling health sees it.
    boot?.phase('recovery', { detail });
    // A daemon with an early listener checks runtimes once it serves the app.
    await service.initialize(seedSkills, !!boot);
    boot?.phase('routes', { detail });
    await app.register(cookie);
    registerSessionSecurity(app, { ...options, analyticsHost: options.analytics?.host }, sessions);
    registerJsonBody(app);
    app.register(async (routes) => registerExternalMcpRoutes(routes, service));
    app.register(async (routes) => registerRemoteMcpRoutes(routes, remoteMcp));
    app.get('/api/health', () => ({
      app: 'pitchcrew',
      version: metadata.version,
      service: options.service ?? false,
      // Tells a caller that started this daemon apart from another one on the same port.
      pid: process.pid,
      ready: true,
      // The ready phase keeps the migration result for a launcher whose poll skipped ahead.
      ...(boot && { phase: boot.current() }),
    }));
    // Sessions live in this process, so a caller can confirm its session came from the daemon it started.
    app.get('/api/session', () => ({ pid: process.pid }));
    registerSnapshot(app, service);
    registerAnalyticsRoutes(app, options.analytics);
    app.register(async (routes) => registerTelemetryRoutes(routes, diagnostics));
    app.register(async (routes) =>
      registerTelemetryRoutes(routes, funnelUsage, '/api/telemetry/funnel'),
    );
    app.register(async (routes) => registerAppUpdateRoutes(routes, options.updates));
    registerChatStream(app, service, chatStreams);
    for (const registerRoutes of [
      registerAgentRoutes,
      registerQualityRoutes,
      registerDetectorRoutes,
      registerBoardRoutes,
      registerOnboardingRoutes,
      registerPacketRulesRoutes,
      registerTrackingRoutes,
      registerLearningRoutes,
      registerProfileSourcesRoutes,
      registerJobSourcesRoutes,
      registerCrewRoutes,
      registerRuntimeMaintenanceRoutes,
      registerRuntimeSetupRoutes,
      registerRuntimeConnectionRoutes,
      registerRuntimeModelPreferenceRoutes,
      registerSkillsRoutes,
      registerRoutinesRoutes,
      registerConnectorsRoutes,
      registerApprovalsRoutes,
      registerBrowserRoutes,
    ])
      app.register(async (routes) => registerRoutes(routes, service));
    app.register(async (routes) => registerBackgroundServiceRoutes(routes, options));
    app.register(async (routes) => registerStorageNoticeRoutes(routes, service, options.directory));
    const ui = options.ui ?? (options.dev ? 'dev' : 'built');
    if (ui === false)
      app.setNotFoundHandler((_req, res) => res.status(404).send({ error: 'Route not found.' }));
    else
      await registerUi(app, ui === 'dev', undefined, {
        dataDirectory: options.directory,
        lifecycle: options.uiCache ?? 'persistent',
      });
    // Callers retain the Node server contract; every plugin is ready before listen().
    await app.ready();
    if (boot) {
      if (boot.cancelled()) throw new Error('Pitchcrew is stopping.');
      boot.serve(handler!);
      served = true;
      boot.phase('ready', { detail });
      afterReady();
    }
    recordOperationalLog(diagnostics, { code: 'daemon_ready', area: 'daemon' });
    // A board that could not close keeps the data folder lock as well as the lease.
    const close = async () => {
      try {
        await shutdown();
      } finally {
        if (boardClosed) await releaseLock();
      }
    };
    return { app, http, service, url, close };
  } catch (error) {
    recordOperationalLog(diagnostics, { code: 'daemon_start_failed', area: 'daemon' });
    await shutdown().catch((closeError: unknown) =>
      console.error(
        `Could not close the board after a failed start: ${closeError instanceof Error ? closeError.message : closeError}`,
      ),
    );
    if (boardClosed) throw error;
    // The caller keeps the data folder lock until this process exits.
    throw markBoardOpen(error instanceof Error ? error : new Error(String(error)));
  }
};
