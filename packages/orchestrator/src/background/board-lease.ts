import Database from 'better-sqlite3';
import { join } from 'node:path';

/** Another process holds the board lease; an interactive start refuses instead of waiting. */
export class BoardLeaseBusyError extends Error {
  override name = 'BoardLeaseBusyError';
}

export interface BoardLeaseOptions {
  /** The background service waits for the other process; an interactive start refuses. */
  wait: boolean;
  /** Runs once when the lease is busy and the start waits. */
  waiting?: () => void;
  cancelled?: () => boolean;
  /** Milliseconds between attempts while waiting. */
  interval?: number;
}

/** Held leases stay reachable: a collected connection would release its lock silently. */
const held = new Set<Database.Database>();

/**
 * The process-lifetime claim on the board files, taken before any board file is read and held
 * until the board closes. It is the write lock of a separate, empty SQLite file (the
 * `lock-mutation.ts` pattern), so the OS releases it when the process dies. Unlike the JSON
 * daemon lock, it cannot be reclaimed from a live owner whose health stopped answering.
 */
export const acquireBoardLease = async (directory: string, options: BoardLeaseOptions) => {
  const database = new Database(join(directory, 'board-lease.sqlite'), { timeout: 0 });
  try {
    for (let announced = false; ;) {
      try {
        database.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== 'SQLITE_BUSY') throw error;
        if (!options.wait)
          throw new BoardLeaseBusyError(
            'Another Pitchcrew process is using this data folder. Stop it first.',
          );
        if (!announced) options.waiting?.();
        announced = true;
        await new Promise((resolve) => setTimeout(resolve, options.interval ?? 500));
        if (options.cancelled?.()) throw new Error('Pitchcrew is stopping.');
      }
    }
  } catch (error) {
    database.close();
    throw error;
  }
  held.add(database);
  return {
    release: () => {
      held.delete(database);
      if (!database.open) return;
      if (database.inTransaction) database.exec('ROLLBACK');
      database.close();
    },
  };
};

export type BoardLease = Awaited<ReturnType<typeof acquireBoardLease>>;
