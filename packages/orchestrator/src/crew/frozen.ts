/** Deeply readonly. Shared board caches hold frozen values; a caller that needs changes copies. */
export type Frozen<T> = T extends (infer Item)[]
  ? readonly Frozen<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: Frozen<T[Key]> }
    : T;

/** Freezes a JSON-derived value in place, skipping parts that are frozen already. */
export const freeze = <T>(value: T): Frozen<T> => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value as Frozen<T>;
};
