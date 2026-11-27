/** Heure locale du cabinet (fuseau IANA des réglages), sans dépendance externe. */

export interface LocalParts {
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:MM` (24 h) */
  time: string;
}

export function localParts(at: Date, timeZone: string): LocalParts {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(at)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function offsetMs(at: Date, timeZone: string): number {
  const { date, time } = localParts(at, timeZone);
  return Date.parse(`${date}T${time}:00.000Z`) - Math.floor(at.getTime() / 60_000) * 60_000;
}

/** Instant UTC du début du jour local `YYYY-MM-DD`. */
export function startOfLocalDayUtc(date: string, timeZone: string): Date {
  const guess = Date.parse(`${date}T00:00:00.000Z`);
  const first = guess - offsetMs(new Date(guess), timeZone);
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

/** Lendemain calendaire d'une date `YYYY-MM-DD`. */
export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
