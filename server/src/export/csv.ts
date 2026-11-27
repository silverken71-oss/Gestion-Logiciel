/**
 * CSV : UTF-8 avec BOM, séparateur `;`, guillemets RFC 4180, fins de ligne CRLF.
 * Les cellules texte sont assainies contre l'injection de formules ; les nombres restent des nombres.
 */
import { sanitizeCell } from './sanitize.js';
import { NARCOTIC_NOTICE, type Cell, type ReportDocument } from './types.js';

export const CSV_SEPARATOR = ';';
const BOM = '\uFEFF';

/** Champ CSV : assaini puis mis entre guillemets si nécessaire. */
export function csvField(value: Cell): string {
  if (value === null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = sanitizeCell(value);
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(cells: readonly Cell[]): string {
  return cells.map(csvField).join(CSV_SEPARATOR);
}

export function toCsv(doc: ReportDocument): Buffer {
  const lines: string[] = [
    csvLine([doc.cabinetName]),
    csvLine([doc.title]),
    csvLine([`Édité le ${doc.generatedAt} par ${doc.generatedBy}`]),
    ...doc.meta.map((m) => csvLine([m])),
    '',
    csvLine(doc.columns.map((c) => c.label)),
    ...doc.rows.map((r) => csvLine(r)),
  ];
  if (doc.narcotic) lines.push('', csvLine([NARCOTIC_NOTICE]));
  return Buffer.from(BOM + lines.join('\r\n') + '\r\n', 'utf8');
}

/** Fichier CSV générique (modèle d'import). */
export function toCsvTable(header: readonly string[], rows: readonly Cell[][]): Buffer {
  const lines = [csvLine(header), ...rows.map((r) => csvLine(r))];
  return Buffer.from(BOM + lines.join('\r\n') + '\r\n', 'utf8');
}
