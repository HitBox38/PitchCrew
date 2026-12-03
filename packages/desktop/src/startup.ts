import type { DaemonBootPhase } from '@pitchcrew/core/desktop-startup';
import { ipcMain, type BrowserWindow } from 'electron';
import { trustedUpdateSender } from './updates/ipc.ts';

/** Milliseconds from process launch to the daemon's first health answer and its readiness. */
export const daemonMarks = { healthMs: 0, readyMs: 0 };
// The launcher's own steps; any other phase came from a daemon health answer.
const launcherPhases = new Set(['probe', 'service-start', 'spawn']);
const afterReady = new Set(['verify-update', 'ready']);

/** Marks the daemon milestones from the launcher's phase stream as each phase arrives. */
export const markDaemonPhase = (phase: DaemonBootPhase) => {
  const now = process.uptime() * 1000;
  if (afterReady.has(phase.id)) daemonMarks.readyMs ||= now;
  else if (!launcherPhases.has(phase.id)) daemonMarks.healthMs ||= now;
};

/** A daemon that was ready at its first answer reports both milestones at once. */
export const finishDaemonMarks = () => {
  daemonMarks.readyMs ||= process.uptime() * 1000;
  daemonMarks.healthMs ||= daemonMarks.readyMs;
};

/**
 * The first app document in the first window can read the process launch clock once. The local
 * startup page before it does not count, and the daemon's ready time is read when asked.
 */
export const installStartupTiming = (
  window: BrowserWindow,
  origin: string,
  daemonReadyMs: () => number,
) => {
  let navigations = 0;
  let consumed = false;
  window.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument || !sameOrigin(details.url, origin)) return;
    if (++navigations > 1) consumed = true;
  });
  window.once('closed', () => {
    consumed = true;
  });
  ipcMain.handle(startupChannel, (event) => {
    if (consumed || !trustedUpdateSender(event, window.webContents, origin)) return null;
    consumed = true;
    return {
      duration_ms: Math.round(process.uptime() * 1000),
      daemon_ready_ms: Math.round(daemonReadyMs()),
    };
  });
};

const sameOrigin = (value: string, origin: string) => {
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
};

const startupChannel = 'pitchcrew:startup:timing';
