import { RuntimeLimitError } from '@pitchcrew/core/run-limits';
import type { RuntimeId } from '@pitchcrew/core';

/** Only provider failure messages reach this parser, never ordinary assistant replies. */
export const runtimeUsageLimit = (runtime: RuntimeId, message: string, now = Date.now()) => {
  if (
    !['claude-code', 'codex'].includes(runtime) ||
    !/(?:hit (?:your |the )?(?:weekly |daily |usage )?limit|usage limit|usage_limit_reached|rate_limit_exceeded|insufficient_quota)/i.test(
      message,
    )
  )
    return null;
  let resetAt: string | null = null;
  const iso = message.match(
    /(?:resets?|try again at)[: ]+(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d))/i,
  );
  if (iso && Number.isFinite(Date.parse(iso[1]))) resetAt = new Date(iso[1]).toISOString();
  const local = message.match(
    /resets?\s+([A-Za-z]{3})\s+(\d{1,2}),?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i,
  );
  if (!resetAt && local) {
    try {
      const [, month, day, hour, minute, period, zone] = local;
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      const parts = (time: number) =>
        Object.fromEntries(formatter.formatToParts(time).map((p) => [p.type, p.value]));
      const year = Number(parts(now).year);
      for (const candidateYear of [year, year + 1]) {
        const target = Date.parse(
          `${month} ${day}, ${candidateYear} ${(Number(hour) % 12) + (period.toLowerCase() === 'pm' ? 12 : 0)}:${minute ?? '00'}:00 GMT`,
        );
        let instant = target;
        for (let i = 0; i < 3; i++) {
          const p = parts(instant);
          instant +=
            target -
            Date.UTC(
              Number(p.year),
              Number(p.month) - 1,
              Number(p.day),
              Number(p.hour),
              Number(p.minute),
              Number(p.second),
            );
        }
        if (instant > now && instant - now <= 32 * 24 * 60 * 60_000) {
          resetAt = new Date(instant).toISOString();
          break;
        }
      }
    } catch {
      /* An unknown timezone keeps the runtime held without guessing a deadline. */
    }
  }
  if (resetAt && Date.parse(resetAt) <= now) resetAt = null;
  return new RuntimeLimitError({
    runtime,
    resetAt,
    detail: `${message.slice(0, 1000)}${resetAt ? ` Resume after ${resetAt}.` : ' Reset time unavailable.'} Switch this agent to another runtime in Crew to continue sooner.`,
  });
};
