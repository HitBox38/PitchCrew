export type BrowserRead = <T>(operation: () => Promise<T>) => Promise<T>;

/** Bound the complete read, including APIs such as evaluate that have no Playwright timeout. */
export const browserReadDeadline = (timeoutMs = 15000): BrowserRead => {
  const deadline = Date.now() + timeoutMs;
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    const remaining = deadline - Date.now();
    const expired = () =>
      new Error(
        'Browser inspection timed out. No fresh snapshot was saved; the form may be incomplete.',
      );
    if (remaining <= 0) throw expired();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(operation),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(expired()), remaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
};
