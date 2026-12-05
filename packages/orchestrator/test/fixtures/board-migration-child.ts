/**
 * A separate Bun process for board-migration-runtime.ts. `stop <directory> <step>` migrates and
 * blocks at a boundary until its parent kills it by PID; `hold <directory>` takes the board lease,
 * starts migrating and pauses mid-copy; `wait` and `refuse` take the lease as the background
 * service and an interactive start do, then migrate; `measure` migrates alone and reports the
 * process's peak RSS as the operating system tracked it, whatever its event loop sampled.
 */
import { prepareBoard, type MigrationStep } from '@pitchcrew/board';
import { acquireBoardLease } from '../../src/background/board-lease.ts';

const [mode, directory, step] = process.argv.slice(2) as [string, string, MigrationStep?];
const build = () => 'runtime-fixture-build';
const block = () => new Promise<never>(() => {});

if (mode === 'stop') {
  await prepareBoard(directory, {
    build,
    step: async (name) => {
      if (name !== step) return;
      console.log(`AT ${name}`);
      await block();
    },
  });
} else if (mode === 'measure') {
  const bun = (globalThis as unknown as { Bun: { gc: (force: boolean) => void } }).Bun;
  const gc = bun.gc;
  let collections = 0;
  // Writable but not configurable in Bun 1.4.
  bun.gc = (force: boolean) => {
    collections++;
    return gc(force);
  };
  const started = performance.now();
  const { kind } = await prepareBoard(directory, { build });
  const seconds = (performance.now() - started) / 1000;
  // Kilobytes, from the OS's peak working set (Windows) or getrusage (POSIX).
  const peakKb = process.resourceUsage().maxRSS;
  console.log(`RESULT ${JSON.stringify({ kind, peakKb, collections, seconds })}`);
} else if (mode === 'hold') {
  await acquireBoardLease(directory, { wait: false });
  await prepareBoard(directory, {
    build,
    step: async (name) => {
      if (name !== 'events') return;
      console.log('HOLDING');
      await block();
    },
  });
} else {
  try {
    const lease = await acquireBoardLease(directory, { wait: mode === 'wait', interval: 100 });
    console.log('LEASED');
    console.log(`RESULT ${JSON.stringify(await prepareBoard(directory, { build }))}`);
    lease.release();
  } catch (error) {
    console.log(`REFUSED ${(error as Error).name}`);
  }
}
