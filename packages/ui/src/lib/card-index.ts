/**
 * The first item per job that `keep` accepts, as `find` would return it, built once per list.
 * Snapshot lists keep their identity while unchanged, so a lookup per board card stays constant
 * time across store updates instead of scanning every run or queue for every card.
 */
export const cardIndex = <T extends { cardId?: string | null }>(
  keep: (item: T) => boolean = () => true,
) => {
  const indexes = new WeakMap<readonly T[], Map<string, T>>();
  return (list: readonly T[]) => {
    let index = indexes.get(list);
    if (!index) {
      index = new Map();
      for (const item of list)
        if (item.cardId && !index.has(item.cardId) && keep(item)) index.set(item.cardId, item);
      indexes.set(list, index);
    }
    return index;
  };
};
