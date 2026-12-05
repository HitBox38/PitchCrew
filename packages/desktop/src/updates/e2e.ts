import { appendFileSync } from 'node:fs';

/**
 * The cross-version update check (`.github/workflows/sxs-spike.yml`) drives updates without a
 * person: it names the version that acts and the steps it takes, and reads a timestamped log.
 * Honoured only together with the isolated end-to-end evidence file.
 */
const log = process.env.PITCHCREW_E2E_FILE ? process.env.PITCHCREW_UPDATE_E2E : undefined;

export const updateE2E = log
  ? {
      from: process.env.PITCHCREW_UPDATE_E2E_FROM ?? '',
      steps: (process.env.PITCHCREW_UPDATE_E2E_STEPS ?? '').split(',').filter(Boolean) as Array<
        'check' | 'download' | 'install' | 'wait'
      >,
      /** `wait` pauses until the harness creates this file. */
      go: process.env.PITCHCREW_UPDATE_E2E_GO ?? '',
    }
  : null;

export const recordUpdateEvent = (event: string, fields: Record<string, unknown> = {}) => {
  if (!log) return;
  try {
    appendFileSync(
      log,
      `${JSON.stringify({ at: Date.now(), event, pid: process.pid, ...fields })}\n`,
    );
  } catch {
    // Evidence only; the app never depends on it.
  }
};
