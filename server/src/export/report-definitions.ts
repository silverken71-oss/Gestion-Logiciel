/**
 * Définitions des rapports exportables (EF-80 à EF-83) : requêtes SQL paramétrées en lecture
 * seule, produisant un `ReportDocument` indépendant du format de sortie.
 * Les dates de péremption sont des jours locaux ; les horodatages sont affichés dans le fuseau du cabinet.
 */
import type { ExportReport } from '@gestion-stock/shared';
import { SETTINGS_DEFAULTS } from '@gestion-stock/shared/schemas/settings';
import type { Tx } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { Cell, ReportColumn, ReportDocument } from './types.js';

export const MAX_EXPORT_ROWS = 50_000;

export interface ReportFilters {
  locationId?: number | undefined;
  categoryId?: number | undefined;
  productId?: number | undefined;
  userId?: number | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export interface ReportContext {
  now: Date;
  generatedBy: string;
}

interface Settings {
  cabinetName: string;
  timezone: string;
  tiers: number[];
}

function readSettings(tx: Tx): Settings {
  const rows = tx.all<{ key: string; value_json: string }>(
    "SELECT key, value_json FROM settings WHERE key IN ('cabinetName','timezone','expiryTiers')",
  );
  const map = new Map(rows.map((r) => [r.key, JSON.parse(r.value_json) as unknown]));
  const tiers = map.get('expiryTiers');
  return {
    cabinetName:
      typeof map.get('cabinetName') === 'string'
        ? (map.get('cabinetName') as string)
        : SETTINGS_DEFAULTS.cabinetName,
    timezone:
      typeof map.get('timezone') === 'string'
        ? (map.get('timezone') as string)
        : SETTINGS_DEFAULTS.timezone,
    tiers: Array.isArray(tiers) ? (tiers as number[]) : [...SETTINGS_DEFAULTS.expiryTiers],
  };
}

// ---- Dates ----

const DTF_CACHE = new Map<string, Intl.DateTimeFormat>();
function dtf(timezone: string): Intl.DateTimeFormat {
  let f = DTF_CACHE.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    DTF_CACHE.set(timezone, f);
  }
  return f;
}

interface LocalParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function localParts(date: Date, timezone: string): LocalParts {
  const p: Record<string, number> = {};
  for (const part of dtf(timezone).formatToParts(date)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return {
    y: p.year ?? 1970,
    mo: p.month ?? 1,
    d: p.day ?? 1,
    h: p.hour ?? 0,
    mi: p.minute ?? 0,
    s: p.second ?? 0,
  };
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD` du jour local. */
export function localToday(date: Date, timezone: string): string {
  const p = localParts(date, timezone);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

/** `JJ/MM/AAAA` depuis `YYYY-MM-DD`. */
export function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** `JJ/MM/AAAA HH:MM` dans le fuseau du cabinet depuis un horodatage ISO UTC. */
export function fmtDateTime(iso: string, timezone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = localParts(d, timezone);
  return `${pad(p.d)}/${pad(p.mo)}/${p.y} ${pad(p.h)}:${pad(p.mi)}`;
}

function addDays(isoDay: string, days: number): string {
  const [y, m, d] = isoDay.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function daysBetween(fromDay: string, toDay: string): number {
  const f = (s: string): number => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((f(toDay) - f(fromDay)) / 86_400_000);
}

/** Instant UTC (ISO) du début du jour local `day`. */
export function localDayStartUtc(day: string, timezone: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  let guess = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timezone);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
    const delta = shown - Date.UTC(y, m - 1, d);
    if (delta === 0) break;
    guess -= delta;
  }
  return new Date(guess).toISOString();
}

// ---- Outils communs ----

const col = (
  key: string,
  label: string,
  weight: number,
  type: ReportColumn['type'] = 'text',
): ReportColumn => ({ key, label, type, weight });

function productLabel(name: string, narcotic: number): string {
  return narcotic ? `${name} [STUPÉFIANT]` : name;
}

/** Filtre optionnel : `null` = pas de filtre (SQL statique `(:x IS NULL OR col = :x)`). */
const opt = (v: number | string | undefined): number | string | null => v ?? null;
/** Plafond de lignes lu (+1 pour détecter le dépassement). */
const ROW_CAP = MAX_EXPORT_ROWS + 1;

function guardRowCount(count: number): void {
  if (count > MAX_EXPORT_ROWS) {
    throw AppError.of('VALIDATION_ERROR', undefined, {
      message: `Trop de lignes (plus de ${MAX_EXPORT_ROWS}) : affinez les filtres.`,
    });
  }
}

function describeFilters(tx: Tx, f: ReportFilters, tz: string): string[] {
  const out: string[] = [];
  if (f.locationId) {
    const r = tx.get<{ name: string }>('SELECT name FROM locations WHERE id = ?', [f.locationId]);
    out.push(`Emplacement : ${r?.name ?? `n° ${f.locationId}`}`);
  }
  if (f.categoryId) {
    const r = tx.get<{ name: string }>('SELECT name FROM categories WHERE id = ?', [f.categoryId]);
    out.push(`Catégorie : ${r?.name ?? `n° ${f.categoryId}`}`);
  }
  if (f.productId) {
    const r = tx.get<{ name: string }>('SELECT name FROM products WHERE id = ?', [f.productId]);
    out.push(`Produit : ${r?.name ?? `n° ${f.productId}`}`);
  }
  if (f.userId) {
    const r = tx.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', [
      f.userId,
    ]);
    out.push(`Utilisateur : ${r?.display_name ?? `n° ${f.userId}`}`);
  }
  if (f.from || f.to) {
    out.push(
      `Période : ${fmtDate(f.from ?? null) || '…'} - ${fmtDate(f.to ?? null) || '…'} (${tz})`,
    );
  }
  return out;
}

interface Header {
  id: string;
  title: string;
}

function baseDoc(
  settings: Settings,
  ctx: ReportContext,
  head: Header,
  meta: string[],
  columns: ReportColumn[],
  rows: Cell[][],
  narcotic: boolean,
  groupBy?: string,
): ReportDocument {
  return {
    id: head.id,
    title: head.title,
    cabinetName: settings.cabinetName,
    generatedAt: fmtDateTime(ctx.now.toISOString(), settings.timezone),
    generatedBy: ctx.generatedBy,
    meta,
    columns,
    rows,
    narcotic,
    ...(groupBy ? { groupBy } : {}),
  };
}

// ---- Stock courant par produit (hors lots périmés) ----

function nonExpiredTotals(tx: Tx, today: string): Map<number, number> {
  const rows = tx.all<{ product_id: number; q: number }>(
    `SELECT l.product_id AS product_id, SUM(sl.quantity) AS q
       FROM stock_lines sl JOIN lots l ON l.id = sl.lot_id
      WHERE sl.quantity > 0 AND (l.expiry_date IS NULL OR l.expiry_date >= ?)
      GROUP BY l.product_id`,
    [today],
  );
  return new Map(rows.map((r) => [r.product_id, r.q]));
}

// ---- Rapports ----

function stockReport(tx: Tx, f: ReportFilters, s: Settings, ctx: ReportContext): ReportDocument {
  const today = localToday(ctx.now, s.timezone);
  const maxTier = Math.max(0, ...s.tiers);
  const totals = nonExpiredTotals(tx, today);
  const lines = tx.all<{
    pid: number;
    name: string;
    narcotic: number;
    low: number;
    category: string;
    location: string;
    lot: string;
    expiry: string | null;
    qty: number;
  }>(
    `SELECT p.id AS pid, p.name AS name, p.narcotic AS narcotic, p.low_threshold AS low,
            c.name AS category, loc.name AS location, lt.lot_number AS lot,
            lt.expiry_date AS expiry, sl.quantity AS qty
       FROM stock_lines sl
       JOIN lots lt ON lt.id = sl.lot_id
       JOIN products p ON p.id = lt.product_id
       JOIN categories c ON c.id = p.category_id
       JOIN locations loc ON loc.id = sl.location_id
      WHERE sl.quantity > 0
        AND (:loc IS NULL OR sl.location_id = :loc)
        AND (:cat IS NULL OR p.category_id = :cat)
        AND (:prod IS NULL OR p.id = :prod)
      ORDER BY p.name_search, loc.name, lt.expiry_date IS NULL, lt.expiry_date, lt.lot_number
      LIMIT :cap`,
    { loc: opt(f.locationId), cat: opt(f.categoryId), prod: opt(f.productId), cap: ROW_CAP },
  );
  guardRowCount(lines.length);
  let narcotic = false;
  const rows: Cell[][] = lines.map((l) => {
    narcotic ||= l.narcotic === 1;
    let state = 'OK';
    if (l.expiry && l.expiry < today) state = 'Périmé';
    else if (l.expiry && l.expiry <= addDays(today, maxTier))
      state = `Périme dans ${daysBetween(today, l.expiry)} j`;
    else if (l.low > 0 && (totals.get(l.pid) ?? 0) <= l.low) state = 'Stock bas';
    return [
      productLabel(l.name, l.narcotic),
      l.category,
      l.location,
      l.lot,
      fmtDate(l.expiry),
      l.qty,
      state,
    ];
  });

  // Ruptures (hors filtre emplacement : un produit sans stock n'a pas d'emplacement).
  if (!f.locationId) {
    const products = tx.all<{ id: number; name: string; narcotic: number; category: string }>(
      `SELECT p.id, p.name, p.narcotic, c.name AS category FROM products p
         JOIN categories c ON c.id = p.category_id
        WHERE p.is_archived = 0 AND p.sample = 0 AND (p.low_threshold > 0 OR p.had_stock = 1)
          AND (:cat IS NULL OR p.category_id = :cat) AND (:prod IS NULL OR p.id = :prod)
        ORDER BY p.name_search`,
      { cat: opt(f.categoryId), prod: opt(f.productId) },
    );
    for (const p of products) {
      if ((totals.get(p.id) ?? 0) > 0) continue;
      narcotic ||= p.narcotic === 1;
      rows.push([productLabel(p.name, p.narcotic), p.category, '', '', '', 0, 'Rupture']);
    }
    guardRowCount(rows.length);
  }

  return baseDoc(
    s,
    ctx,
    { id: 'stock', title: 'Inventaire du stock' },
    describeFilters(tx, f, s.timezone),
    [
      col('product', 'Produit', 4),
      col('category', 'Catégorie', 2),
      col('location', 'Emplacement', 2),
      col('lot', 'Lot', 1.5),
      col('expiry', 'Péremption', 1.5),
      col('quantity', 'Quantité', 1.2, 'int'),
      col('state', 'État', 2),
    ],
    rows,
    narcotic,
  );
}

interface OrderLine {
  pid: number;
  name: string;
  narcotic: number;
  supplier: string | null;
  unit: string;
  pack: number;
  low: number;
  target: number;
  had: number;
}

export interface OrderSuggestion {
  supplier: string;
  name: string;
  narcotic: boolean;
  unit: string;
  current: number;
  low: number;
  target: number;
  suggested: number;
  reason: string;
}

/** Suggestions de commande (EF-81/EF-62) : échantillons et produits archivés exclus. */
export function orderSuggestions(tx: Tx, today: string, f: ReportFilters): OrderSuggestion[] {
  const totals = nonExpiredTotals(tx, today);
  const products = tx.all<OrderLine>(
    `SELECT p.id AS pid, p.name AS name, p.narcotic AS narcotic, p.supplier AS supplier,
            p.stock_unit AS unit, p.pack_size AS pack, p.low_threshold AS low,
            p.target_qty AS target, p.had_stock AS had
       FROM products p
      WHERE p.is_archived = 0 AND p.sample = 0
        AND (:cat IS NULL OR p.category_id = :cat) AND (:prod IS NULL OR p.id = :prod)`,
    { cat: opt(f.categoryId), prod: opt(f.productId) },
  );
  // Manque en trousse : cible − présent (lots non périmés) par emplacement de trousse.
  const kit = tx.all<{ pid: number; missing: number; present: number }>(
    `SELECT ki.product_id AS pid,
            SUM(MAX(0, ki.target_qty - COALESCE(pr.q, 0))) AS missing,
            SUM(MIN(ki.target_qty, COALESCE(pr.q, 0))) AS present
       FROM kit_items ki
       JOIN locations loc ON loc.id = ki.location_id AND loc.is_archived = 0
       LEFT JOIN (
         SELECT lt.product_id AS product_id, sl.location_id AS location_id, SUM(sl.quantity) AS q
           FROM stock_lines sl JOIN lots lt ON lt.id = sl.lot_id
          WHERE sl.quantity > 0 AND (lt.expiry_date IS NULL OR lt.expiry_date >= ?)
          GROUP BY lt.product_id, sl.location_id
       ) pr ON pr.product_id = ki.product_id AND pr.location_id = ki.location_id
      GROUP BY ki.product_id`,
    [today],
  );
  const kitByProduct = new Map(kit.map((k) => [k.pid, k]));
  const out: OrderSuggestion[] = [];
  for (const p of products) {
    const q = totals.get(p.pid) ?? 0;
    const k = kitByProduct.get(p.pid);
    const below = q <= p.low && (p.low > 0 || (q === 0 && p.had === 1));
    const outside = q - (k?.present ?? 0);
    const kitShortfall = k && k.missing > outside ? k.missing - Math.max(0, outside) : 0;
    if (!below && kitShortfall <= 0) continue;
    const need = Math.max(below ? p.target - q : 0, kitShortfall);
    const suggested = need > 0 ? Math.ceil(need / p.pack) * p.pack : 0;
    out.push({
      supplier: p.supplier?.trim() || 'Sans fournisseur',
      name: p.name,
      narcotic: p.narcotic === 1,
      unit: p.unit,
      current: q,
      low: p.low,
      target: p.target,
      suggested,
      reason: q === 0 && below ? 'Rupture' : below ? 'Stock bas' : 'Trousse incomplète',
    });
  }
  out.sort((a, b) => {
    if (a.supplier === 'Sans fournisseur' && b.supplier !== 'Sans fournisseur') return 1;
    if (b.supplier === 'Sans fournisseur' && a.supplier !== 'Sans fournisseur') return -1;
    return a.supplier.localeCompare(b.supplier, 'fr') || a.name.localeCompare(b.name, 'fr');
  });
  return out;
}

function ordersReport(tx: Tx, f: ReportFilters, s: Settings, ctx: ReportContext): ReportDocument {
  const today = localToday(ctx.now, s.timezone);
  const list = orderSuggestions(tx, today, f);
  guardRowCount(list.length);
  return baseDoc(
    s,
    ctx,
    { id: 'orders', title: 'Liste à commander' },
    describeFilters(tx, { categoryId: f.categoryId, productId: f.productId }, s.timezone),
    [
      col('supplier', 'Fournisseur', 2.5),
      col('product', 'Produit', 4),
      col('current', 'Stock actuel', 1.2, 'int'),
      col('low', 'Seuil', 1, 'int'),
      col('target', 'Cible', 1, 'int'),
      col('suggested', 'Quantité suggérée', 1.5, 'int'),
      col('unit', 'Unité', 1.2),
      col('reason', 'Motif', 2),
    ],
    list.map((o) => [
      o.supplier,
      productLabel(o.name, o.narcotic ? 1 : 0),
      o.current,
      o.low,
      o.target,
      o.suggested,
      o.unit,
      o.reason,
    ]),
    list.some((o) => o.narcotic),
    'supplier',
  );
}

function expiryReport(tx: Tx, f: ReportFilters, s: Settings, ctx: ReportContext): ReportDocument {
  const today = localToday(ctx.now, s.timezone);
  const horizon = addDays(today, Math.max(0, ...s.tiers));
  const lines = tx.all<{
    name: string;
    narcotic: number;
    lot: string;
    expiry: string;
    location: string;
    qty: number;
  }>(
    `SELECT p.name AS name, p.narcotic AS narcotic, lt.lot_number AS lot, lt.expiry_date AS expiry,
            loc.name AS location, sl.quantity AS qty
       FROM stock_lines sl
       JOIN lots lt ON lt.id = sl.lot_id
       JOIN products p ON p.id = lt.product_id
       JOIN locations loc ON loc.id = sl.location_id
      WHERE sl.quantity > 0 AND lt.expiry_date IS NOT NULL AND lt.expiry_date <= :until
        AND (:from IS NULL OR lt.expiry_date >= :from)
        AND (:loc IS NULL OR sl.location_id = :loc)
        AND (:cat IS NULL OR p.category_id = :cat)
        AND (:prod IS NULL OR p.id = :prod)
      ORDER BY lt.expiry_date, p.name_search, loc.name
      LIMIT :cap`,
    {
      until: f.to && f.to < horizon ? f.to : horizon,
      from: opt(f.from),
      loc: opt(f.locationId),
      cat: opt(f.categoryId),
      prod: opt(f.productId),
      cap: ROW_CAP,
    },
  );
  guardRowCount(lines.length);
  return baseDoc(
    s,
    ctx,
    { id: 'expiry', title: 'Péremptions' },
    [
      `Lots périmés ou périmant d'ici ${fmtDate(horizon)}`,
      ...describeFilters(tx, f, s.timezone).filter((m) => !m.startsWith('Utilisateur')),
    ],
    [
      col('product', 'Produit', 4),
      col('lot', 'Lot', 1.5),
      col('expiry', 'Péremption', 1.5),
      col('days', 'Jours restants', 1.3, 'int'),
      col('location', 'Emplacement', 2),
      col('quantity', 'Quantité', 1.2, 'int'),
      col('state', 'État', 2),
    ],
    lines.map((l) => {
      const days = daysBetween(today, l.expiry);
      return [
        productLabel(l.name, l.narcotic),
        l.lot,
        fmtDate(l.expiry),
        days,
        l.location,
        l.qty,
        days < 0 ? 'Périmé' : `Périme dans ${days} j`,
      ];
    }),
    lines.some((l) => l.narcotic === 1),
  );
}

const MOVEMENT_LABELS: Record<string, string> = {
  ENTREE: 'Entrée',
  SORTIE: 'Sortie',
  TRANSFERT: 'Transfert',
  REGULARISATION: 'Régularisation',
  ANNULATION: 'Annulation',
};
const REASON_LABELS: Record<string, string> = {
  SOIN: 'Soin',
  PERIME: 'Périmé',
  CASSE: 'Casse',
  PERTE: 'Perte',
  DON: 'Don',
  AUTRE: 'Autre',
  INVENTAIRE: 'Inventaire',
  CORRECTION: 'Correction',
  CONTROLE_TROUSSE: 'Contrôle trousse',
};

function movementsReport(
  tx: Tx,
  f: ReportFilters,
  s: Settings,
  ctx: ReportContext,
): ReportDocument {
  const lines = tx.all<{
    occurred_at: string;
    type: string;
    name: string;
    narcotic: number;
    lot: string;
    expiry: string | null;
    qty: number;
    from_loc: string | null;
    to_loc: string | null;
    reason: string | null;
    note: string | null;
    user: string;
  }>(
    `SELECT m.occurred_at, m.type, p.name AS name, p.narcotic AS narcotic, lt.lot_number AS lot,
            lt.expiry_date AS expiry, m.quantity AS qty, lf.name AS from_loc, lto.name AS to_loc,
            m.reason, m.note, u.display_name AS user
       FROM movements m
       JOIN lots lt ON lt.id = m.lot_id
       JOIN products p ON p.id = lt.product_id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN locations lf ON lf.id = m.from_location_id
       LEFT JOIN locations lto ON lto.id = m.to_location_id
      WHERE (:prod IS NULL OR p.id = :prod)
        AND (:cat IS NULL OR p.category_id = :cat)
        AND (:user IS NULL OR m.user_id = :user)
        AND (:loc IS NULL OR m.from_location_id = :loc OR m.to_location_id = :loc)
        AND (:from IS NULL OR m.occurred_at >= :from)
        AND (:to IS NULL OR m.occurred_at < :to)
      ORDER BY m.occurred_at DESC, m.id DESC
      LIMIT :cap`,
    {
      prod: opt(f.productId),
      cat: opt(f.categoryId),
      user: opt(f.userId),
      loc: opt(f.locationId),
      from: f.from ? localDayStartUtc(f.from, s.timezone) : null,
      to: f.to ? localDayStartUtc(addDays(f.to, 1), s.timezone) : null,
      cap: ROW_CAP,
    },
  );
  guardRowCount(lines.length);
  return baseDoc(
    s,
    ctx,
    { id: 'movements', title: 'Historique des mouvements' },
    describeFilters(tx, f, s.timezone),
    [
      col('date', 'Date', 2),
      col('type', 'Type', 1.6),
      col('product', 'Produit', 3.5),
      col('lot', 'Lot', 1.4),
      col('expiry', 'Péremption', 1.5),
      col('quantity', 'Quantité', 1.1, 'int'),
      col('from', 'Depuis', 1.8),
      col('to', 'Vers', 1.8),
      col('reason', 'Motif', 1.6),
      col('note', 'Note', 2.5),
      col('user', 'Utilisateur', 2),
    ],
    lines.map((l) => [
      fmtDateTime(l.occurred_at, s.timezone),
      MOVEMENT_LABELS[l.type] ?? l.type,
      productLabel(l.name, l.narcotic),
      l.lot,
      fmtDate(l.expiry),
      l.qty,
      l.from_loc ?? '',
      l.to_loc ?? '',
      l.reason ? (REASON_LABELS[l.reason] ?? l.reason) : '',
      l.note ?? '',
      l.user,
    ]),
    lines.some((l) => l.narcotic === 1),
  );
}

const AUDIT_DATA_EXPORT_MAX = 1000;

function auditReport(tx: Tx, f: ReportFilters, s: Settings, ctx: ReportContext): ReportDocument {
  const lines = tx.all<{
    id: number;
    ts: string;
    user: string | null;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    ip: string | null;
    data_json: string;
  }>(
    `SELECT a.id, a.ts, u.display_name AS user, a.action, a.entity_type, a.entity_id, a.ip, a.data_json
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE (:user IS NULL OR a.user_id = :user)
        AND (:from IS NULL OR a.ts >= :from)
        AND (:to IS NULL OR a.ts < :to)
      ORDER BY a.id DESC
      LIMIT :cap`,
    {
      user: opt(f.userId),
      from: f.from ? localDayStartUtc(f.from, s.timezone) : null,
      to: f.to ? localDayStartUtc(addDays(f.to, 1), s.timezone) : null,
      cap: ROW_CAP,
    },
  );
  guardRowCount(lines.length);
  return baseDoc(
    s,
    ctx,
    { id: 'audit', title: "Journal d'audit" },
    describeFilters(tx, { userId: f.userId, from: f.from, to: f.to }, s.timezone),
    [
      col('id', 'N°', 0.8, 'int'),
      col('date', 'Date', 2),
      col('user', 'Utilisateur', 2),
      col('action', 'Action', 2.5),
      col('entity', 'Entité', 1.5),
      col('entityId', 'Identifiant', 1.2),
      col('ip', 'Adresse IP', 1.6),
      col('data', 'Détails', 5),
    ],
    lines.map((l) => [
      l.id,
      fmtDateTime(l.ts, s.timezone),
      l.user ?? 'Système',
      l.action,
      l.entity_type ?? '',
      l.entity_id ?? '',
      l.ip ?? '',
      l.data_json.length > AUDIT_DATA_EXPORT_MAX
        ? `${l.data_json.slice(0, AUDIT_DATA_EXPORT_MAX)}…`
        : l.data_json,
    ]),
    false,
  );
}

function inventoryReport(
  tx: Tx,
  sessionId: number,
  s: Settings,
  ctx: ReportContext,
): ReportDocument {
  const session = tx.get<{
    status: string;
    started_at: string;
    closed_at: string | null;
    location: string | null;
  }>(
    `SELECT i.status, i.started_at, i.closed_at, loc.name AS location
       FROM inventory_sessions i LEFT JOIN locations loc ON loc.id = i.location_id WHERE i.id = ?`,
    [sessionId],
  );
  if (!session) throw AppError.of('NOT_FOUND');
  const lines = tx.all<{
    name: string;
    narcotic: number;
    location: string;
    lot: string;
    expiry: string | null;
    counted: number;
    current: number | null;
  }>(
    `SELECT p.name AS name, p.narcotic AS narcotic, loc.name AS location, lt.lot_number AS lot,
            lt.expiry_date AS expiry, il.counted_qty AS counted, sl.quantity AS current
       FROM inventory_lines il
       JOIN lots lt ON lt.id = il.lot_id
       JOIN products p ON p.id = lt.product_id
       JOIN locations loc ON loc.id = il.location_id
       LEFT JOIN stock_lines sl ON sl.lot_id = il.lot_id AND sl.location_id = il.location_id
      WHERE il.session_id = ?
      ORDER BY p.name_search, loc.name, lt.expiry_date
      LIMIT ?`,
    [sessionId, ROW_CAP],
  );
  guardRowCount(lines.length);
  return baseDoc(
    s,
    ctx,
    { id: `inventory-${sessionId}`, title: `Inventaire n° ${sessionId}` },
    [
      `Périmètre : ${session.location ?? 'Global'} - statut : ${session.status}`,
      `Démarré le ${fmtDateTime(session.started_at, s.timezone)}${
        session.closed_at ? `, clos le ${fmtDateTime(session.closed_at, s.timezone)}` : ''
      }`,
    ],
    [
      col('product', 'Produit', 4),
      col('location', 'Emplacement', 2),
      col('lot', 'Lot', 1.5),
      col('expiry', 'Péremption', 1.5),
      col('counted', 'Quantité comptée', 1.5, 'int'),
      col('current', 'Stock actuel', 1.3, 'int'),
      col('gap', 'Écart', 1, 'int'),
    ],
    lines.map((l) => [
      productLabel(l.name, l.narcotic),
      l.location,
      l.lot,
      fmtDate(l.expiry),
      l.counted,
      l.current ?? 0,
      l.counted - (l.current ?? 0),
    ]),
    lines.some((l) => l.narcotic === 1),
  );
}

function kitCheckReport(tx: Tx, checkId: number, s: Settings, ctx: ReportContext): ReportDocument {
  const check = tx.get<{
    checked_at: string;
    result: string;
    note: string | null;
    location: string;
    user: string;
  }>(
    `SELECT k.checked_at, k.result, k.note, loc.name AS location, u.display_name AS user
       FROM kit_checks k JOIN locations loc ON loc.id = k.location_id JOIN users u ON u.id = k.user_id
      WHERE k.id = ?`,
    [checkId],
  );
  if (!check) throw AppError.of('NOT_FOUND');
  const lines = tx.all<{
    name: string;
    narcotic: number;
    expected: number;
    present: number;
    nearest: string | null;
    ok: number;
  }>(
    `SELECT p.name AS name, p.narcotic AS narcotic, kl.expected_qty AS expected,
            kl.present_qty AS present, kl.nearest_expiry AS nearest, kl.conforming AS ok
       FROM kit_check_lines kl JOIN products p ON p.id = kl.product_id
      WHERE kl.check_id = ? ORDER BY p.name_search`,
    [checkId],
  );
  return baseDoc(
    s,
    ctx,
    { id: `kit-check-${checkId}`, title: `Contrôle de trousse n° ${checkId}` },
    [
      `Trousse : ${check.location} - contrôlé par ${check.user} le ${fmtDateTime(check.checked_at, s.timezone)}`,
      `Résultat : ${check.result === 'CONFORME' ? 'Conforme' : 'Non conforme'}`,
      ...(check.note ? [`Note : ${check.note}`] : []),
    ],
    [
      col('product', 'Produit', 4),
      col('expected', 'Attendu', 1.2, 'int'),
      col('present', 'Présent', 1.2, 'int'),
      col('nearest', 'Péremption la plus proche', 2),
      col('ok', 'Conforme', 1.2),
    ],
    lines.map((l) => [
      productLabel(l.name, l.narcotic),
      l.expected,
      l.present,
      fmtDate(l.nearest),
      l.ok === 1 ? 'Oui' : 'Non',
    ]),
    lines.some((l) => l.narcotic === 1),
  );
}

/** Construit le document du rapport demandé (`stock`, `orders`, `expiry`, `movements`, `audit`, `inventory-N`, `kit-check-N`). */
export function buildReport(
  tx: Tx,
  report: string,
  filters: ReportFilters,
  ctx: ReportContext,
): ReportDocument {
  const s = readSettings(tx);
  const inv = /^inventory-(\d+)$/.exec(report);
  if (inv) return inventoryReport(tx, Number(inv[1]), s, ctx);
  const kit = /^kit-check-(\d+)$/.exec(report);
  if (kit) return kitCheckReport(tx, Number(kit[1]), s, ctx);
  switch (report as ExportReport) {
    case 'stock':
      return stockReport(tx, filters, s, ctx);
    case 'orders':
      return ordersReport(tx, filters, s, ctx);
    case 'expiry':
      return expiryReport(tx, filters, s, ctx);
    case 'movements':
      return movementsReport(tx, filters, s, ctx);
    case 'audit':
      return auditReport(tx, filters, s, ctx);
    default:
      throw AppError.of('NOT_FOUND');
  }
}
