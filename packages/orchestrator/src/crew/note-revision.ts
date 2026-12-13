import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { pipeline } from 'node:stream/promises';

type Fingerprint = { stamp: string; digest: string; settled: boolean; observed: number };
const notes = new WeakMap<object, Map<string, Fingerprint>>();

// NTFS can give two rapid writes exactly the same file identity, length and times.
// Hash recent writes through a stream, then recheck once after the clock tick has
// passed. Stable notes keep their digest and cost only a stat on subsequent polls.
export const noteRevisions = (owner: object, paths: string[]) => {
  const cache = notes.get(owner) ?? new Map<string, Fingerprint>();
  notes.set(owner, cache);
  const active = new Set(paths);
  for (const path of cache.keys()) if (!active.has(path)) cache.delete(path);
  return async (path: string, stat: Stats, now = Date.now()) => {
    const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    const last = cache.get(path);
    // Imported files may be stamped in the future. Bound the recheck window
    // by when we first saw this stamp even if the filesystem clock is ahead.
    const observed = last?.stamp === stamp ? last.observed : now;
    const settled = now - Math.min(observed, Math.max(stat.mtimeMs, stat.ctimeMs)) > 1000;
    if (last?.stamp === stamp && last.settled) return [stamp, last.digest];
    if (!stat.isFile() || (settled && last?.stamp !== stamp)) {
      cache.delete(path);
      return [stamp];
    }
    const hash = createHash('sha256');
    await pipeline(createReadStream(path), hash);
    const digest = hash.digest('hex');
    cache.set(path, { stamp, digest, settled, observed });
    return [stamp, digest];
  };
};
