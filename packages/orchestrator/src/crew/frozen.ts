/** Deeply readonly. Shared board caches hold frozen values; a caller that needs changes copies. */
export type Frozen<T> = T extends (infer Item)[]
  ? readonly Frozen<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: Frozen<T[Key]> }
    : T;

const freezeTree = (value: object): void => {
  if (Object.isFrozen(value)) return;
  Object.freeze(value);
  // The walk is most of the cost: index and key loops allocate nothing per object.
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const child: unknown = value[index];
      if (child !== null && typeof child === 'object') freezeTree(child);
    }
    return;
  }
  for (const key in value) {
    const child: unknown = (value as Record<string, unknown>)[key];
    if (child !== null && typeof child === 'object') freezeTree(child);
  }
};

/** Freezes a JSON-derived value in place, skipping parts that are frozen already. */
export const freeze = <T>(value: T): Frozen<T> => {
  if (value !== null && typeof value === 'object') freezeTree(value);
  return value as Frozen<T>;
};
