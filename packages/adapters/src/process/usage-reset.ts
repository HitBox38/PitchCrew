/** Reset timestamps are read only from provider failure messages. */
export const usageReset = (message: string, now: number): string | null => {
  const timestamp = message.match(
    /(?:resets?(?:[_ ]at)?|try again at)["':=\s]+(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)|\d{13}|\d{10})(?!\d)/i,
  )?.[1];
  if (timestamp) {
    const instant = /^\d+$/.test(timestamp)
      ? Number(timestamp) * (timestamp.length === 10 ? 1000 : 1)
      : Date.parse(timestamp);
    if (Number.isFinite(instant) && instant > now) return new Date(instant).toISOString();
  }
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
