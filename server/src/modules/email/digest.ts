/**
 * Contenu du récapitulatif quotidien (besoins §5.4) : sujet, texte et HTML (échappé).
 * Noms de produits, lots, quantités, dates uniquement : aucune donnée patient.
 */
import type { AlertSeverity, AlertType } from '@gestion-stock/shared';

export const DIGEST_MAX_LINES = 50;

export interface DigestAlert {
  id: number;
  type: AlertType;
  severity: AlertSeverity;
  tierDays: number | null;
  details: Record<string, unknown>;
}

export interface DigestInput {
  cabinetName: string;
  alerts: readonly DigestAlert[];
  baseUrl: string | null;
  lastAuditHmac: string | null;
  reminder: boolean;
}

export interface DigestContent {
  subject: string;
  text: string;
  html: string;
  /** Identifiants des alertes détaillées (≤ 50) puis omises : toutes sont considérées notifiées. */
  alertIds: number[];
}

const SECTIONS: { title: string; match: (a: DigestAlert) => boolean }[] = [
  { title: 'Périmés', match: (a) => a.type === 'PERIME' },
  { title: 'Ruptures', match: (a) => a.type === 'RUPTURE' },
  { title: 'Péremptions proches', match: (a) => a.type === 'PEREMPTION_PROCHE' },
  { title: 'Stocks bas', match: (a) => a.type === 'STOCK_BAS' },
  {
    title: 'Trousses',
    match: (a) => a.type === 'CONTROLE_TROUSSE_RETARD' || a.type === 'TROUSSE_INCOMPLETE',
  },
];

/** Retire CR/LF et caractères de contrôle (injection d'en-têtes). */
export function oneLine(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').trim();
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function str(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? oneLine(String(v)) : '';
}

function frDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function describeAlert(a: DigestAlert): string {
  const d = a.details;
  const name = str(d.productName);
  const lot = str(d.lotNumber) ? ` lot ${str(d.lotNumber)}` : '';
  switch (a.type) {
    case 'PERIME':
      return `${name}${lot} : périmé depuis le ${frDate(str(d.expiryDate))} (qté ${str(d.quantity)})`;
    case 'RUPTURE':
      return `${name} : rupture de stock`;
    case 'PEREMPTION_PROCHE':
      return `${name}${lot} : expire le ${frDate(str(d.expiryDate))} (palier ${a.tierDays ?? '?'} j, qté ${str(d.quantity)})`;
    case 'STOCK_BAS':
      return `${name} : stock bas (${str(d.quantity)} pour un seuil de ${str(d.lowThreshold)})`;
    case 'CONTROLE_TROUSSE_RETARD':
      return `${str(d.locationName)} : contrôle en retard`;
    case 'TROUSSE_INCOMPLETE':
      return `${str(d.locationName)} : ${name} incomplet (${str(d.present)}/${str(d.target)}${
        Number(d.expiredQuantity) > 0 ? `, ${str(d.expiredQuantity)} périmé(s)` : ''
      })`;
  }
}

export function buildDigest(input: DigestInput): DigestContent {
  const total = input.alerts.length;
  const critical = input.alerts.filter((a) => a.severity === 'critical').length;
  const cabinet = oneLine(input.cabinetName) || 'Cabinet';
  const subject = oneLine(
    `[${cabinet}] Stock : ${total} alerte(s) dont ${critical} critique(s)`,
  ).slice(0, 200);

  let remaining = DIGEST_MAX_LINES;
  const textLines: string[] = [];
  const htmlParts: string[] = [];
  for (const section of SECTIONS) {
    const items = input.alerts.filter(section.match);
    if (items.length === 0) continue;
    const shown = items.slice(0, Math.max(0, remaining));
    remaining -= shown.length;
    if (shown.length === 0) continue;
    textLines.push('', `${section.title} (${items.length})`);
    htmlParts.push(`<h3>${escapeHtml(section.title)} (${items.length})</h3><ul>`);
    for (const a of shown) {
      const line = describeAlert(a);
      textLines.push(`- ${line}`);
      htmlParts.push(`<li>${escapeHtml(line)}</li>`);
    }
    htmlParts.push('</ul>');
  }
  const omitted = total - (DIGEST_MAX_LINES - remaining);
  if (omitted > 0) {
    textLines.push('', `... et ${omitted} autres : voir le tableau de bord.`);
    htmlParts.push(`<p>... et ${omitted} autres : voir le tableau de bord.</p>`);
  }

  const intro = input.reminder
    ? 'Rappel hebdomadaire : alertes critiques toujours actives.'
    : 'Nouvelles alertes ou alertes aggravées depuis le dernier envoi.';
  const footer: string[] = [];
  if (input.baseUrl) footer.push(`Tableau de bord : ${input.baseUrl}`);
  if (input.lastAuditHmac) footer.push(`Dernier HMAC du journal d'audit : ${input.lastAuditHmac}`);

  const text = [intro, ...textLines, '', ...footer].join('\n');
  const html =
    `<p>${escapeHtml(intro)}</p>${htmlParts.join('')}` +
    footer.map((f) => `<p>${escapeHtml(f)}</p>`).join('');
  return { subject, text, html, alertIds: input.alerts.map((a) => a.id) };
}
