import type { DesktopBootPhase } from '@pitchcrew/core/desktop-startup';

const labels: Record<string, string> = {
  probe: 'Looking for a running Pitchcrew',
  'service-start': 'Starting the background service',
  spawn: 'Starting the local service',
  starting: 'Waiting for the local service',
  loading: 'Loading Pitchcrew',
  board: 'Opening your board',
  migration: 'Updating board storage',
  failed: 'Pitchcrew could not start',
  recovery: 'Recovering unfinished work',
  routes: 'Preparing the app',
  'verify-update': 'Checking the installed update',
  ready: 'Local service ready',
  updates: 'Preparing app updates',
  permissions: 'Setting permissions',
  browsers: 'Starting the browser',
  open: 'Opening Pitchcrew',
  update: 'Installing the update',
  rollback: 'Stopping the version that failed to start',
};

/** Known steps have a label; an unknown one shows its own detail. */
export const phaseLabel = (phase: DesktopBootPhase) =>
  labels[phase.id] ?? (phase.detail || 'Preparing…');

/** The step line read out on change: its label, plus the detail a known step reported. */
export const phaseStatus = (phase: DesktopBootPhase) =>
  phase.detail && labels[phase.id] ? `${labels[phase.id]}: ${phase.detail}` : phaseLabel(phase);

export const phaseState = (phases: DesktopBootPhase[], index: number) =>
  phases[index].error ? 'failed' : index === phases.length - 1 ? 'current' : 'done';
