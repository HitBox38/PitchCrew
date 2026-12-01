import { usageReset } from './usage-reset.ts';
import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import type { RuntimeId } from '@pitchcrew/core';

// Stderr can include quota warnings alongside unrelated failures.
const exhaustedQuota =
  /\b(?:hit (?:your |the )?(?:(?:weekly|daily) )?(?:usage )?limit|usage limit (?:has been )?(?:reached|exceeded)|(?:reached|exceeded) (?:your |the )?usage limit|usage_limit_reached|insufficient_quota)\b/i;

/** Only CLI failure diagnostics reach this parser, never ordinary assistant replies. */
export const runtimeUsageLimit = (runtime: RuntimeId, message: string, now = Date.now()) => {
  if (!['claude-code', 'codex'].includes(runtime) || !exhaustedQuota.test(message)) return null;
  const resetAt = usageReset(message, now);
  return new RuntimeLimitError({
    runtime,
    resetAt,
    detail: `${message.slice(0, 1000)}${resetAt ? ` Resume after ${resetAt}.` : ' Reset time unavailable.'} Use Retry now after resolving the limit, or switch runtimes.`,
  });
};
