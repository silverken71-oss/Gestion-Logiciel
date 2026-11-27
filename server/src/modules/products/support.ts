/** Utilitaires communs au catalogue : normalisation de recherche, date locale, réglages. */
import type { Tx } from '../../db/tx.js';
import type { Clock } from '../../types.js';

/** Minuscules sans accents (stocké dans `products.name_search`). */
export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Échappe `%`, `_` et `\` pour un LIKE ... ESCAPE '\'. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function setting<T>(tx: Tx, key: string, fallback: T): T {
  const row = tx.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
    key,
  ]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

/** Date du jour `YYYY-MM-DD` dans le fuseau du cabinet. */
export function localToday(tx: Tx, clock: Clock): string {
  const timeZone = setting(tx, 'timezone', 'Europe/Paris');
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(clock.now());
  } catch {
    return clock.now().toISOString().slice(0, 10);
  }
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Différence en jours entiers entre deux dates `YYYY-MM-DD` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / 86_400_000,
  );
}

/** Plus grand palier de péremption (jours) : au-delà, pas d'alerte « péremption proche ». */
export function maxExpiryTier(tx: Tx): number {
  const tiers = setting<number[]>(tx, 'expiryTiers', [90, 30, 7]);
  return tiers.length > 0 ? Math.max(...tiers) : 0;
}

export function defaultKitPeriodDays(tx: Tx): number {
  return setting(tx, 'defaultKitPeriodDays', 30);
}
