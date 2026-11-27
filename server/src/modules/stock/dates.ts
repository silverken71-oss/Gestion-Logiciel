/**
 * Dates locales du cabinet (§6) : la date de référence est celle du fuseau configuré
 * (`settings.timezone`), jamais la date UTC.
 */
import { SETTINGS_DEFAULTS } from '@gestion-stock/shared/schemas/settings';
import type { Tx } from '../../db/tx.js';

const DAY_MS = 86_400_000;

/** Fuseau du cabinet (réglage `timezone`), repli sur la valeur par défaut si illisible. */
export function cabinetTimezone(tx: Tx): string {
  const row = tx.get<{ value_json: string }>(
    "SELECT value_json FROM settings WHERE key = 'timezone'",
  );
  try {
    const tz: unknown = row ? JSON.parse(row.value_json) : null;
    if (typeof tz === 'string') {
      new Intl.DateTimeFormat('fr', { timeZone: tz });
      return tz;
    }
  } catch {
    /* fuseau invalide : défaut */
  }
  return SETTINGS_DEFAULTS.timezone;
}

/** Paliers de péremption (jours, triés croissants). */
export function expiryTiers(tx: Tx): number[] {
  const row = tx.get<{ value_json: string }>(
    "SELECT value_json FROM settings WHERE key = 'expiryTiers'",
  );
  try {
    const v: unknown = row ? JSON.parse(row.value_json) : null;
    if (Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0)) {
      return (v as number[]).slice().sort((a, b) => a - b);
    }
  } catch {
    /* défaut */
  }
  return [...SETTINGS_DEFAULTS.expiryTiers].sort((a, b) => a - b);
}

/** Date locale `YYYY-MM-DD` de l'instant `now` dans le fuseau `tz`. */
export function localDate(now: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Décalage (ms) du fuseau `tz` à l'instant `instant` (heure locale − UTC). */
function offsetMs(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Instant UTC (ISO) du début du jour local `date` (`YYYY-MM-DD`) dans le fuseau `tz`. */
export function localMidnightUtc(date: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let instant = guess - offsetMs(guess, tz);
  instant = guess - offsetMs(instant, tz); // second passage : changement d'heure
  return new Date(instant).toISOString();
}

/** Lendemain d'une date calendaire. */
export function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d) + DAY_MS).toISOString().slice(0, 10);
}

/** Nombre de jours de `from` à `to` (dates calendaires). */
export function daysBetween(from: string, to: string): number {
  const toUtc = (s: string): number => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}
