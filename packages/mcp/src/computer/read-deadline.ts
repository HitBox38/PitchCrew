export type BrowserRead = <T>(operation: () => Promise<T>) => Promise<T>;

export class BrowserReadTimeoutError extends Error {
  constructor() {
    super('Browser inspection timed out. No fresh snapshot was saved; the form may be incomplete.');
  }
}

/** Bound the complete read, including APIs such as evaluate that have no Playwright timeout. */
export const browserReadDeadline = (timeoutMs = 15000): BrowserRead => {
  const deadline = Date.now() + timeoutMs;
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new BrowserReadTimeoutError();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(operation),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new BrowserReadTimeoutError()), remaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
};
