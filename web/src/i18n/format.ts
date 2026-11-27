/**
 * Formats français (§7.2) : dates JJ/MM/AAAA, virgule décimale, pluriels simples.
 * Fonctions pures, sans dépendance au fuseau du poste pour les dates calendaires.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** `2026-03-05` → `05/03/2026` (chaîne vide si invalide). */
export function formatDate(iso: string | null | undefined): string {
  const m = iso ? ISO_DATE.exec(iso) : null;
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Saisie française → ISO `YYYY-MM-DD`, ou `null` si la date n'existe pas.
 * Accepte `5/3/2026`, `05.03.2026`, `05-03-26` (siècle 2000), `05032026`.
 */
export function parseFrenchDate(input: string): string | null {
  const raw = input.trim();
  let d: number, m: number, y: number;
  const sep = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2}|\d{4})$/.exec(raw);
  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(raw);
  if (sep) {
    d = Number(sep[1]);
    m = Number(sep[2]);
    y = Number(sep[3]);
    if (sep[3]!.length === 2) y += 2000;
  } else if (compact) {
    d = Number(compact[1]);
    m = Number(compact[2]);
    y = Number(compact[3]);
  } else {
    return null;
  }
  return isRealDate(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** Insère les barres au fil de la frappe : `0503` → `05/03`, `05032026` → `05/03/2026`. */
export function maskDateInput(input: string): string {
  // Autres séparateurs (« 05.03.2027 ») : saisie laissée telle quelle.
  if (/[^\d/]/.test(input)) return input.slice(0, 10);
  const digits = input.replace(/\//g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

const numberFormat = new Intl.NumberFormat('fr-FR');

/** Nombre au format français (espace fine insécable des milliers, virgule décimale). */
export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

/** `plural(3, 'boîte')` → `3 boîtes` ; forme plurielle explicite possible. */
export function plural(
  n: number,
  singular: string,
  pluralForm = /[sxz]$/i.test(singular) ? singular : `${singular}s`,
): string {
  return `${formatNumber(n)} ${Math.abs(n) >= 2 ? pluralForm : singular}`;
}

/** Horodatage ISO → `27/11/2026 à 08:15` dans le fuseau donné (défaut : poste). */
export function formatDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} à ${get('hour')}:${get('minute')}`;
}

/** Durée restante lisible : `1 min 05 s`, `45 s`. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const min = Math.floor(s / 60);
  const sec = s % 60;
  return min > 0 ? `${min} min ${pad(sec)} s` : `${sec} s`;
}
