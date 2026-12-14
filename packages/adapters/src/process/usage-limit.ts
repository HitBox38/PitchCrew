import { absoluteUsageReset, usageReset } from './usage-reset.ts';
import { RuntimeLimitError, type RuntimeUsageLimit } from '@pitchcrew/core/run-limits';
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

/** On restart keep only holds with a known, unexpired deadline. Relative clocks need the
 * original failure time, so only recover absolute dates from legacy diagnostics. */
export const restoreUsageLimit = (limit: RuntimeUsageLimit, now: number) => {
  const resetAt = limit.resetAt ?? absoluteUsageReset(limit.detail);
  if (!resetAt || Date.parse(resetAt) <= now) return undefined;
  return limit.resetAt
    ? limit
    : {
        ...limit,
        resetAt,
        detail: limit.detail.replace(' Reset time unavailable.', ` Resume after ${resetAt}.`),
      };
};
