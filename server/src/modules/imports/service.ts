/**
 * Import CSV de produits (EF-17, §5.6).
 *
 * 1. `dry-run` : décodage (UTF-8 / Windows-1252), analyse, validation ligne à ligne, rapport ;
 *    si aucune erreur, un jeton à usage unique lié au fichier (SHA-256), à l'administrateur et
 *    valable 15 minutes est renvoyé.
 * 2. `commit` : même fichier + jeton ; revalidation puis insertion de TOUTES les lignes dans une
 *    seule transaction (aucun import partiel), audit `IMPORT_DONE`.
 *
 * Les valeurs sont stockées telles que saisies (après normalisation) : la neutralisation des
 * formules est faite à l'export (`export/sanitize.ts`).
 */
import { toGtin14 } from '@gestion-stock/shared/barcode';
import { IMPORT_LIMITS } from '@gestion-stock/shared/schemas/imports';
import type { Tx } from '../../db/tx.js';
import { randomToken, safeEqual, sha256Hex } from '../../crypto/tokens.js';
import { AppError } from '../../errors.js';
import type { Actor, Clock } from '../../types.js';
import type { AuditService } from '../audit/service.js';
import { toCsvTable } from '../../export/csv.js';
import { decodeCsv, parseCsv, type CsvEncoding } from './csv-parse.js';

export const IMPORT_TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING_TOKENS = 20;
const MAX_REPORTED_ERRORS = 1000;

/** Colonnes reconnues (en-tête normalisé : minuscules, sans accents, `_`). */
export const IMPORT_COLUMNS = [
  'nom',
  'categorie',
  'unite',
  'conditionnement',
  'seuil_bas',
  'quantite_cible',
  'fournisseur',
  'suivi_lot',
  'peremption_obligatoire',
  'chaine_froid',
  'stupefiant',
  'echantillon',
  'code_barres',
  'notes',
] as const;
type ImportColumn = (typeof IMPORT_COLUMNS)[number];
const REQUIRED: readonly ImportColumn[] = ['nom', 'categorie'];

const ALIASES: Record<string, ImportColumn> = {
  produit: 'nom',
  nom_produit: 'nom',
  unite_de_stock: 'unite',
  taille_conditionnement: 'conditionnement',
  seuil: 'seuil_bas',
  cible: 'quantite_cible',
  lot: 'suivi_lot',
  peremption: 'peremption_obligatoire',
  froid: 'chaine_froid',
  chaine_du_froid: 'chaine_froid',
  code_barre: 'code_barres',
  codebarre: 'code_barres',
  note: 'notes',
};

export interface ImportError {
  row: number;
  column: string | null;
  message: string;
}

export interface ProductRow {
  row: number;
  name: string;
  nameSearch: string;
  categoryId: number;
  unit: string;
  packSize: number;
  lowThreshold: number;
  targetQty: number;
  supplier: string | null;
  tracksLot: number;
  expiryRequired: number;
  coldChain: number;
  narcotic: number;
  sample: number;
  barcode: { type: string; value: string; normalized: string } | null;
  notes: string | null;
}

export interface ValidationResult {
  encoding: CsvEncoding;
  totalRows: number;
  products: ProductRow[];
  errors: ImportError[];
}

/** Minuscules sans accents (colonne `products.name_search`). */
export function searchKey(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function normalizeHeader(h: string): string {
  return searchKey(h.replace(/^\uFEFF/, ''))
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/u;

const TRUE_VALUES = new Set(['oui', 'o', 'yes', 'y', 'vrai', 'true', '1', 'x']);
const FALSE_VALUES = new Set(['non', 'n', 'no', 'faux', 'false', '0']);

function toBuffer(body: unknown): Buffer {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  throw AppError.of('IMPORT_INVALID', undefined, { message: 'Fichier vide.' });
}

function barcodeType(code: string): string {
  if (code.length === 8) return 'EAN8';
  if (code.length === 12) return 'UPCA';
  if (code.length === 14) return 'GTIN14';
  return code.startsWith('3400') ? 'CIP13' : 'EAN13';
}

/** Analyse et valide le fichier ; ne modifie rien. */
export function validateImport(tx: Tx, body: unknown): ValidationResult {
  const bytes = toBuffer(body);
  if (bytes.length === 0) {
    throw AppError.of('IMPORT_INVALID', undefined, { message: 'Fichier vide.' });
  }
  if (bytes.length > IMPORT_LIMITS.maxBytes) throw AppError.of('PAYLOAD_TOO_LARGE');
  const { text, encoding } = decodeCsv(bytes);
  const { rows } = parseCsv(text);
  const header = rows[0];
  if (!header) throw AppError.of('IMPORT_INVALID', undefined, { message: 'Fichier vide.' });

  const errors: ImportError[] = [];
  const addError = (row: number, column: string | null, message: string): void => {
    if (errors.length < MAX_REPORTED_ERRORS) errors.push({ row, column, message });
  };

  // En-tête.
  const index = new Map<ImportColumn, number>();
  header.forEach((raw, i) => {
    const norm = normalizeHeader(raw);
    if (norm === '') return;
    const colName = (IMPORT_COLUMNS as readonly string[]).includes(norm)
      ? (norm as ImportColumn)
      : ALIASES[norm];
    if (!colName) {
      addError(1, raw.slice(0, 60), 'Colonne inconnue');
    } else if (index.has(colName)) {
      addError(1, raw.slice(0, 60), 'Colonne en double');
    } else {
      index.set(colName, i);
    }
  });
  for (const req of REQUIRED) {
    if (!index.has(req)) addError(1, req, 'Colonne obligatoire absente');
  }
  const dataRows = rows.slice(1);
  if (errors.length > 0) return { encoding, totalRows: dataRows.length, products: [], errors };

  // Référentiels.
  const categories = new Map(
    tx
      .all<{
        id: number;
        name: string;
        tracks: number;
        expiry: number;
      }>(
        `SELECT id, name, default_tracks_lot AS tracks, default_expiry_required AS expiry
           FROM categories WHERE is_archived = 0`,
      )
      .map((c) => [searchKey(c.name), c]),
  );
  const existingNames = new Set(
    tx
      .all<{ name_search: string }>('SELECT name_search FROM products WHERE is_archived = 0')
      .map((r) => r.name_search),
  );
  const seenNames = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  const products: ProductRow[] = [];

  dataRows.forEach((cells, k) => {
    const rowNo = k + 2;
    const before = errors.length;
    const get = (c: ImportColumn): string => {
      const i = index.get(c);
      const v = i === undefined ? '' : (cells[i] ?? '');
      return v.normalize('NFC').trim();
    };
    const textField = (c: ImportColumn, max: number, required: boolean): string | null => {
      const v = get(c);
      if (CONTROL.test(v)) {
        addError(rowNo, c, 'Caractère non autorisé');
        return null;
      }
      if (v === '') {
        if (required) addError(rowNo, c, 'Valeur obligatoire');
        return null;
      }
      if (v.length > max) {
        addError(rowNo, c, `${max} caractères maximum`);
        return null;
      }
      return v;
    };
    const intField = (c: ImportColumn, min: number, max: number, def: number): number => {
      const v = get(c).replace(/\s/g, '');
      if (v === '') return def;
      if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > max) {
        addError(rowNo, c, `Nombre entier attendu entre ${min} et ${max}`);
        return def;
      }
      return Number(v);
    };
    const boolField = (c: ImportColumn, def: number): number => {
      const v = searchKey(get(c));
      if (v === '') return def;
      if (TRUE_VALUES.has(v)) return 1;
      if (FALSE_VALUES.has(v)) return 0;
      addError(rowNo, c, 'Valeur attendue : oui ou non');
      return def;
    };

    if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim() !== '')) {
      addError(rowNo, null, "Plus de cellules que de colonnes dans l'en-tête");
    }
    const name = textField('nom', 200, true);
    const catName = textField('categorie', 60, true);
    const category = catName ? categories.get(searchKey(catName)) : undefined;
    if (catName && !category) addError(rowNo, 'categorie', `Catégorie inconnue : ${catName}`);
    const unit = textField('unite', 30, false) ?? 'unité';
    const packSize = intField('conditionnement', 1, 100_000, 1);
    const lowThreshold = intField('seuil_bas', 0, 1_000_000, 0);
    const targetQty = intField('quantite_cible', 0, 1_000_000, 0);
    const supplier = textField('fournisseur', 100, false);
    const tracksLot = boolField('suivi_lot', category?.tracks ?? 0);
    const expiryRequired = boolField('peremption_obligatoire', category?.expiry ?? 0);
    const coldChain = boolField('chaine_froid', 0);
    const narcotic = boolField('stupefiant', 0);
    const sample = boolField('echantillon', 0);
    const notes = textField('notes', 140, false);

    let barcode: ProductRow['barcode'] = null;
    const rawCode = get('code_barres').replace(/\s/g, '');
    if (rawCode !== '') {
      if (/^\d+$/.test(rawCode) && [8, 12, 13, 14].includes(rawCode.length)) {
        const gtin = toGtin14(rawCode);
        if (!gtin) addError(rowNo, 'code_barres', 'Clé de contrôle du code-barres incorrecte');
        else barcode = { type: barcodeType(rawCode), value: rawCode, normalized: gtin };
      } else if (/^[\x21-\x7E]{1,64}$/.test(rawCode)) {
        barcode = { type: 'INTERNAL', value: rawCode, normalized: `INT:${rawCode}` };
      } else {
        addError(rowNo, 'code_barres', 'Code-barres invalide');
      }
    }
    if (barcode) {
      const prev = seenCodes.get(barcode.normalized);
      if (prev) addError(rowNo, 'code_barres', `Code-barres déjà présent ligne ${prev}`);
      else if (
        tx.get('SELECT 1 FROM barcodes WHERE normalized = ?', [barcode.normalized]) !== undefined
      )
        addError(rowNo, 'code_barres', 'Code-barres déjà attribué à un produit');
      else seenCodes.set(barcode.normalized, rowNo);
    }

    const nameSearch = name ? searchKey(name) : '';
    if (name) {
      const prev = seenNames.get(nameSearch);
      if (prev) addError(rowNo, 'nom', `Produit en double (ligne ${prev})`);
      else if (existingNames.has(nameSearch)) addError(rowNo, 'nom', 'Produit déjà existant');
      else seenNames.set(nameSearch, rowNo);
    }

    if (errors.length === before && name && category) {
      products.push({
        row: rowNo,
        name,
        nameSearch,
        categoryId: category.id,
        unit,
        packSize,
        lowThreshold,
        targetQty,
        supplier,
        tracksLot,
        expiryRequired,
        coldChain,
        narcotic,
        sample,
        barcode,
        notes,
      });
    }
  });

  if (dataRows.length === 0) addError(1, null, 'Aucune ligne de données');
  return { encoding, totalRows: dataRows.length, products, errors };
}

interface PendingToken {
  token: string;
  fileHash: string;
  userId: number;
  expiresAt: number;
}

export interface ImportsService {
  dryRun(
    tx: Tx,
    actor: Actor,
    body: unknown,
  ): {
    mode: 'dry-run';
    token: string | null;
    totalRows: number;
    validRows: number;
    errors: ImportError[];
  };
  commit(
    tx: Tx,
    actor: Actor,
    body: unknown,
    token: string,
    ip: string,
  ): { mode: 'commit'; imported: number };
  template(): Buffer;
}

export function createImportsService(deps: {
  clock: Clock;
  audit: Pick<AuditService, 'record'>;
}): ImportsService {
  // Jetons en mémoire (processus unique, §1) : un redémarrage impose un nouveau dry-run.
  let pending: PendingToken[] = [];
  const prune = (now: number): void => {
    pending = pending.filter((p) => p.expiresAt > now);
  };

  return {
    dryRun(tx, actor, body) {
      const bytes = toBuffer(body);
      const result = validateImport(tx, bytes);
      const ok = result.errors.length === 0 && result.products.length > 0;
      let token: string | null = null;
      if (ok) {
        const now = deps.clock.now().getTime();
        prune(now);
        token = randomToken(24);
        pending = [
          ...pending.filter((p) => p.userId !== actor.userId),
          {
            token,
            fileHash: sha256Hex(bytes),
            userId: actor.userId,
            expiresAt: now + IMPORT_TOKEN_TTL_MS,
          },
        ].slice(-MAX_PENDING_TOKENS);
      }
      return {
        mode: 'dry-run',
        token,
        totalRows: result.totalRows,
        validRows: result.products.length,
        errors: result.errors,
      };
    },

    commit(tx, actor, body, token, ip) {
      const bytes = toBuffer(body);
      const now = deps.clock.now().getTime();
      prune(now);
      const fileHash = sha256Hex(bytes);
      const entry = pending.find((p) => safeEqual(p.token, token));
      // Jeton à usage unique : consommé dès la première tentative.
      if (entry) pending = pending.filter((p) => p !== entry);
      if (!entry || entry.userId !== actor.userId || !safeEqual(entry.fileHash, fileHash)) {
        throw AppError.of('IMPORT_INVALID', undefined, {
          message: 'Jeton invalide ou expiré, ou fichier modifié : relancez la vérification.',
        });
      }
      const result = validateImport(tx, bytes);
      if (result.errors.length > 0 || result.products.length === 0) {
        throw AppError.of(
          'IMPORT_INVALID',
          { errors: result.errors.slice(0, 50) },
          { message: 'Le fichier contient des erreurs : aucun produit importé.' },
        );
      }
      const ts = new Date(now).toISOString();
      for (const p of result.products) {
        const id = tx.run(
          `INSERT INTO products (name, name_search, category_id, stock_unit, pack_size, low_threshold,
             target_qty, supplier, tracks_lot, expiry_required, cold_chain, narcotic, sample, notes,
             created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            p.name,
            p.nameSearch,
            p.categoryId,
            p.unit,
            p.packSize,
            p.lowThreshold,
            p.targetQty,
            p.supplier,
            p.tracksLot,
            p.expiryRequired,
            p.coldChain,
            p.narcotic,
            p.sample,
            p.notes,
            actor.userId,
            ts,
            ts,
          ],
        ).lastInsertRowid;
        if (p.barcode) {
          tx.run(
            'INSERT INTO barcodes (product_id, type, value, normalized, created_at) VALUES (?, ?, ?, ?, ?)',
            [id, p.barcode.type, p.barcode.value, p.barcode.normalized, ts],
          );
        }
      }
      deps.audit.record(tx, actor, {
        action: 'IMPORT_DONE',
        entityType: 'product',
        ip,
        data: {
          imported: result.products.length,
          encoding: result.encoding,
          fileSha256: fileHash,
          narcotics: result.products.filter((p) => p.narcotic === 1).length,
        },
      });
      return { mode: 'commit', imported: result.products.length };
    },

    template() {
      return toCsvTable(IMPORT_COLUMNS, [
        [
          'Paracétamol 500 mg comprimé',
          'Médicament',
          'boîte',
          1,
          2,
          6,
          'Grossiste A',
          'oui',
          'oui',
          'non',
          'non',
          'non',
          '',
          '',
        ],
      ]);
    },
  };
}
