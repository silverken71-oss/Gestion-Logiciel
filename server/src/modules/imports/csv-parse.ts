/**
 * Lecture du CSV d'import : détection d'encodage (UTF-8 / UTF-16 avec BOM / Windows-1252),
 * séparateur automatique (`;` `,` tabulation), guillemets RFC 4180, limites strictes.
 * Fonctions pures, sans E/S.
 */
import { IMPORT_LIMITS } from '@gestion-stock/shared/schemas/imports';
import { AppError } from '../../errors.js';

export type CsvEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

/** Caractères Windows-1252 des octets 0x80–0x9F (le reste = Latin-1). */
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
  0x0152, 0x8d, 0x017d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc,
  0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];

function decodeCp1252(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    out += String.fromCharCode(b >= 0x80 && b <= 0x9f ? (CP1252_HIGH[b - 0x80] ?? b) : b);
  }
  return out;
}

export interface DecodedCsv {
  text: string;
  encoding: CsvEncoding;
}

/** Décode les octets : BOM d'abord, puis UTF-8 strict, à défaut Windows-1252 (export Excel FR). */
export function decodeCsv(bytes: Uint8Array): DecodedCsv {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'utf-16le',
    };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return { text: new TextDecoder('utf-16le').decode(swapped), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: decodeCp1252(bytes), encoding: 'windows-1252' };
  }
}

export interface ParsedCsv {
  delimiter: string;
  /** Lignes de cellules ; la première est l'en-tête. Numéro de ligne = index + 1. */
  rows: string[][];
}

function fail(message: string): never {
  throw AppError.of('IMPORT_INVALID', undefined, { message });
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  let best = ';';
  let bestCount = -1;
  for (const d of [';', ',', '\t']) {
    // Hors guillemets.
    let count = 0;
    let quoted = false;
    for (const ch of firstLine) {
      if (ch === '"') quoted = !quoted;
      else if (ch === d && !quoted) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** Analyse RFC 4180 avec limites (lignes de données, colonnes, longueur de cellule). */
export function parseCsv(text: string): ParsedCsv {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  let i = 0;
  const n = text.length;

  const pushCell = (): void => {
    if (cell.length > IMPORT_LIMITS.maxCellLength) {
      fail(
        `Ligne ${rows.length + 1} : cellule de plus de ${IMPORT_LIMITS.maxCellLength} caractères.`,
      );
    }
    row.push(cell);
    if (row.length > IMPORT_LIMITS.maxColumns) {
      fail(`Plus de ${IMPORT_LIMITS.maxColumns} colonnes.`);
    }
    cell = '';
    wasQuoted = false;
  };
  const pushRow = (): void => {
    pushCell();
    // Ligne entièrement vide ignorée.
    if (!(row.length === 1 && row[0] === '' && !wasQuoted)) rows.push(row);
    row = [];
    if (rows.length > IMPORT_LIMITS.maxRows + 1) {
      fail(`Plus de ${IMPORT_LIMITS.maxRows} lignes de données.`);
    }
  };

  while (i < n) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      if (cell.length > IMPORT_LIMITS.maxCellLength) {
        fail(`Cellule de plus de ${IMPORT_LIMITS.maxCellLength} caractères.`);
      }
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
      wasQuoted = true;
      i++;
    } else if (ch === delimiter) {
      pushCell();
      i++;
    } else if (ch === '\r' || ch === '\n') {
      pushRow();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      cell += ch;
      i++;
    }
  }
  if (quoted) fail('Guillemet non fermé : le fichier est malformé.');
  if (cell !== '' || row.length > 0) pushRow();
  return { delimiter, rows };
}
