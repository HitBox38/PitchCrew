const maxRecordBytes = 4_000_000;
const maxTurnBytes = 64_000_000;
const warningBytes = 48_000_000;

export const runtimeOutputLimitMessage = 'Runtime output exceeded its limit.';

/** Discard each JSONL record after processing it. Bound both the buffered record and the turn. */
export const runtimeOutput = (
  read: (event: Record<string, unknown>) => void,
  onNearLimit?: () => void,
) => {
  let buffer = '';
  let recordBytes = 0;
  let turnBytes = 0;

  const append = (part: string) => {
    recordBytes += Buffer.byteLength(part);
    if (recordBytes > maxRecordBytes) return false;
    buffer += part;
    return true;
  };
  const finishRecord = () => {
    const line = buffer;
    buffer = '';
    recordBytes = 0;
    if (!line.trim()) return;
    try {
      read(JSON.parse(line) as Record<string, unknown>);
    } catch {
      /* Runtimes can print plain text alongside JSON events. */
    }
  };

  return {
    write: (chunk: string) => {
      turnBytes += Buffer.byteLength(chunk);
      if (turnBytes > maxTurnBytes) return false;
      if (onNearLimit && turnBytes >= warningBytes) {
        onNearLimit();
        onNearLimit = undefined;
      }
      let start = 0;
      for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', start)) {
        if (!append(chunk.slice(start, end))) return false;
        finishRecord();
        start = end + 1;
      }
      return append(chunk.slice(start));
    },
    finish: finishRecord,
  };
};
