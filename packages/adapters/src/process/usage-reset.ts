/** Absolute deadlines can also be recovered from a diagnostic saved by an older daemon. */
export const absoluteUsageReset = (message: string): string | null => {
  const timestamp = message.match(
    /(?:resets?(?:[_ ]at)?|try again at)["':=\s]+(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)|\d{13}|\d{10})(?!\d)/i,
  )?.[1];
  if (timestamp) {
    const instant = /^\d+$/.test(timestamp)
      ? Number(timestamp) * (timestamp.length === 10 ? 1000 : 1)
      : Date.parse(timestamp);
    if (Number.isFinite(instant)) return new Date(instant).toISOString();
  }
  // Codex prints this calendar date in the CLI's local timezone.
  const dated = message.match(
    /\btry again at (Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) (\d{1,2})(?:st|nd|rd|th)?, (\d{4}) (\d{1,2}):(\d{2}) (am|pm)\b/i,
  );
  if (!dated) return null;
  const [, month, day, year, hour, minute, period] = dated;
  if (+hour < 1 || +hour > 12 || +minute > 59) return null;
  const monthIndex = 'jan feb mar apr may jun jul aug sep oct nov dec'
    .split(' ')
    .indexOf(month.slice(0, 3).toLowerCase());
  const clock = (+hour % 12) + (period.toLowerCase() === 'pm' ? 12 : 0);
  const date = new Date(+year, monthIndex, +day, clock, +minute);
  if (date.getDate() !== +day || date.getHours() !== clock) return null;
  return date.toISOString();
};

/** Reset timestamps are read only from provider failure messages. */
export const usageReset = (message: string, now: number): string | null => {
  const absolute = absoluteUsageReset(message);
  // A fresh rejection with a stale deadline must not trigger an immediate retry loop.
  if (absolute && Date.parse(absolute) > now) return absolute;
  const local = message.match(
    /resets?\s+(?:([A-Za-z]{3})\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i,
  );
  if (!local) return null;
  const [, month, day, hour, minute = '00', period, zone] = local;
  if (Number(hour) < 1 || Number(hour) > 12 || Number(minute) > 59) return null;
  try {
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
      Object.fromEntries(
        formatter.formatToParts(time).map((part) => [part.type, Number(part.value)]),
      );
    const current = parts(now);
    const clock = (Number(hour) % 12) + (period.toLowerCase() === 'pm' ? 12 : 0);
    const today = month
      ? Date.parse(`${month} ${day}, ${current.year} ${clock}:${minute}:00 GMT`)
      : Date.UTC(current.year, current.month - 1, current.day, clock, Number(minute));
    if (month && new Date(today).getUTCDate() !== Number(day)) return null;
    for (const target of [
      today,
      month
        ? Date.parse(`${month} ${day}, ${current.year + 1} ${clock}:${minute}:00 GMT`)
        : today + 24 * 60 * 60_000,
    ]) {
      let instant = target;
      for (let attempt = 0; attempt < 3; attempt++) {
        const p = parts(instant);
        instant += target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
      }
      const p = parts(instant);
      const matches = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) === target;
      if (matches && instant > now && instant - now <= 32 * 24 * 60 * 60_000)
        return new Date(instant).toISOString();
    }
  } catch {
    /* Unknown or invalid clock/timezone: retain an explicitly clearable hold. */
  }
  return null;
};
