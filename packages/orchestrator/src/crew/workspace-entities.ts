import type { Board } from '@pitchcrew/board';
import type { BoardEvent } from '@pitchcrew/core';

/** Large immutable evidence is read once, then only when a new event changes its entity. */
export const workspaceEntities = <Row extends { id: string }, Entity>(
  kind: BoardEvent['kind'],
  select: string,
  decode: (row: Row) => Entity,
  bindings: readonly string[] = [],
) => {
  const caches = new WeakMap<Board, { cursor: number; entities: Map<string, Entity> }>();
  return (board: Board): Entity[] => {
    // An outer transaction may still roll back. Never cache its uncommitted projections.
    const cacheable = !board.db.inTransaction;
    const entities = board.db.transaction(() => {
      const cursor =
        (board.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number | null }).id ??
        0;
      const cache = cacheable ? caches.get(board) : undefined;
      if (cache?.cursor === cursor) return cache.entities;
      // Map order is projection insertion order, also the order of each entity's first event.
      let values = cache?.entities ?? new Map<string, Entity>();
      if (!cache) {
        for (const row of board.db.prepare(select + ' ORDER BY rowid').all(...bindings) as Row[])
          values.set(row.id, decode(row));
      } else {
        const changed = board.db
          .prepare(
            `SELECT json_extract(json,'$.entityId') AS id FROM events
           WHERE id > ? AND json_extract(json,'$.kind')=? GROUP BY 1 ORDER BY min(id)`,
          )
          .all(cache.cursor, kind) as { id: string }[];
        if (changed.length) {
          values = new Map(values);
          const byId = board.db.prepare(select + ' AND id=?');
          for (const { id } of changed) {
            const row = byId.get(...bindings, id) as Row | undefined;
            if (row) values.set(id, decode(row));
            else values.delete(id);
          }
        }
      }
      if (cacheable) caches.set(board, { cursor, entities: values });
      return values;
    })();
    return structuredClone([...entities.values()].reverse());
  };
};
