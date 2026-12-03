import type { Board } from '@pitchcrew/board';
import type { BoardEvent } from '@pitchcrew/core';
import { readDataVersion, readEventHead } from './board-cursor.ts';
import { freeze, type Frozen } from './frozen.ts';

interface EntityCache<Entity> {
  cursor: number;
  version: number;
  entities: Map<string, Frozen<Entity>>;
  /** Shared by every read until the set changes. */
  list: readonly Frozen<Entity>[];
}

/**
 * Large immutable evidence is read once, then only when a new event changes its entity. A commit
 * from another connection, which may change rows without an event, reloads the whole set. Entities
 * and lists are frozen, so unchanged entities are shared between lists without copies.
 */
export const workspaceEntities = <Row extends { id: string }, Entity>(
  kind: BoardEvent['kind'],
  select: string,
  decode: (row: Row) => Entity,
  bindings: readonly string[] = [],
) => {
  const caches = new WeakMap<Board, EntityCache<Entity>>();
  return (board: Board): readonly Frozen<Entity>[] => {
    // An outer transaction may still roll back. Never cache its uncommitted projections.
    const cacheable = !board.db.inTransaction;
    return board.db.transaction(() => {
      // Read inside the transaction, `data_version` names the snapshot that every read here sees.
      const version = readDataVersion(board.db);
      const cursor = readEventHead(board.db);
      const previous = cacheable ? caches.get(board) : undefined;
      const cache = previous?.version === version ? previous : undefined;
      if (cache?.cursor === cursor) return cache.list;
      // Map order is projection insertion order, also the order of each entity's first event.
      let values = cache?.entities ?? new Map<string, Frozen<Entity>>();
      if (!cache) {
        for (const row of board.db.prepare(select + ' ORDER BY rowid').all(...bindings) as Row[])
          values.set(row.id, freeze(decode(row)));
      } else {
        const changed = board.db
          .prepare(
            `SELECT json_extract(json,'$.entityId') AS id FROM events
           WHERE id > ? AND json_extract(json,'$.kind')=? GROUP BY 1 ORDER BY min(id)`,
          )
          .all(cache.cursor, kind) as { id: string }[];
        if (!changed.length) {
          caches.set(board, { ...cache, cursor });
          return cache.list;
        }
        values = new Map(values);
        const byId = board.db.prepare(select + ' AND id=?');
        for (const { id } of changed) {
          const row = byId.get(...bindings, id) as Row | undefined;
          if (row) values.set(id, freeze(decode(row)));
          else values.delete(id);
        }
      }
      // The entities are frozen already; only the new list needs it.
      const list = Object.freeze([...values.values()].reverse());
      if (cacheable) caches.set(board, { cursor, version, entities: values, list });
      return list;
    })();
  };
};
