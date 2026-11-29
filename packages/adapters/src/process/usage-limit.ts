import { usageReset } from './usage-reset.ts';
import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import type { RuntimeId } from '@pitchcrew/core';

/** Only provider failure messages reach this parser, never ordinary assistant replies. */
export const runtimeUsageLimit = (runtime: RuntimeId, message: string, now = Date.now()) => {
  if (
    !['claude-code', 'codex'].includes(runtime) ||
    !/(?:hit (?:your |the )?(?:weekly |daily |usage )?limit|usage limit|usage_limit_reached|insufficient_quota)/i.test(
      message,
    )
  )
    return null;
  const resetAt = usageReset(message, now);
  return new RuntimeLimitError({
    runtime,
    resetAt,
    detail: `${message.slice(0, 1000)}${resetAt ? ` Resume after ${resetAt}.` : ' Reset time unavailable.'} Use Retry now in Settings > Runtimes after resolving the limit, or switch runtimes.`,
  });
};
