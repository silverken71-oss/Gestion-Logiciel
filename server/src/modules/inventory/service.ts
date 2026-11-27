/**
 * Inventaires (EF-40 à EF-43) : sessions par emplacement ou globales, lignes comptées,
 * écarts (théorique = stock courant), validation par mouvements REGULARISATION motif INVENTAIRE.
 *
 * - Une seule session ouverte par emplacement (index unique) ; une session globale exclut toute
 *   session d'emplacement ouverte, et inversement.
 * - À la validation, l'écart est recalculé sur le stock courant : les mouvements survenus pendant
 *   le comptage sont pris en compte (§3).
 * - Les produits non comptés ne sont pas modifiés, sauf `zeroUncounted` confirmé (EF-43).
 */
import { randomUUID } from 'node:crypto';
import type { InventoryStatus } from '@gestion-stock/shared';
import type { z } from 'zod';
import type {
  CreateInventoryInput,
  InventoryDetail,
  InventoryLine,
  InventoryListQuery,
  InventoryList,
  InventorySummary,
  PutInventoryLineInput,
  ValidateInventoryInput,
} from '@gestion-stock/shared/schemas/inventory';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import {
  findOrCreateLot,
  getLot,
  insertMovement,
  requireLocation,
  requireLot,
  requireProduct,
  type NewMovement,
} from '../stock/repo.js';

type Out<T extends z.ZodType> = z.output<T>;
type Summary = Out<typeof InventorySummary>;
type Line = Out<typeof InventoryLine>;

/** Nombre maximal de lignes par `operationId` (CHECK `line_no BETWEEN 1 AND 500`). */
const LINES_PER_OPERATION = 500;

interface SessionRow {
  id: number;
  location_id: number | null;
  location_name: string | null;
  status: InventoryStatus;
  zero_uncounted: number;
  started_by: number;
  started_by_name: string;
  started_at: string;
  closed_by: number | null;
  closed_by_name: string | null;
  closed_at: string | null;
  counted_lines: number;
}

const SESSION_SELECT = `
SELECT s.id, s.location_id, loc.name AS location_name, s.status, s.zero_uncounted,
       s.started_by, su.display_name AS started_by_name, s.started_at,
       s.closed_by, cu.display_name AS closed_by_name, s.closed_at,
       (SELECT count(*) FROM inventory_lines il WHERE il.session_id = s.id) AS counted_lines
  FROM inventory_sessions s
  JOIN users su ON su.id = s.started_by
  LEFT JOIN users cu ON cu.id = s.closed_by
  LEFT JOIN locations loc ON loc.id = s.location_id`;
const SESSION_BY_ID = `${SESSION_SELECT} WHERE s.id = ?`;
const SESSION_LIST = `${SESSION_SELECT} WHERE (:status IS NULL OR s.status = :status)
  ORDER BY s.started_at DESC, s.id DESC LIMIT :limit OFFSET :offset`;
const SESSION_COUNT = `SELECT count(*) AS n FROM inventory_sessions s WHERE (:status IS NULL OR s.status = :status)`;

function toSummary(r: SessionRow): Summary {
  return {
    id: r.id,
    location: r.location_id === null ? null : { id: r.location_id, name: r.location_name ?? '' },
    status: r.status,
    zeroUncounted: r.zero_uncounted === 1,
    startedBy: { id: r.started_by, displayName: r.started_by_name },
    startedAt: r.started_at,
    closedBy:
      r.closed_by === null ? null : { id: r.closed_by, displayName: r.closed_by_name ?? '' },
    closedAt: r.closed_at,
    countedLines: r.counted_lines,
  };
}

function requireSession(tx: Tx, id: number): SessionRow {
  const s = tx.get<SessionRow>(SESSION_BY_ID, [id]);
  if (!s) throw AppError.of('NOT_FOUND', { entity: 'inventory' });
  return s;
}

function requireOpen(s: SessionRow): void {
  if (s.status !== 'EN_COURS') throw AppError.of('INVENTORY_CLOSED');
}

interface LineRow {
  lot_id: number;
  product_id: number;
  product_name: string;
  lot_number: string;
  expiry_date: string | null;
  location_id: number;
  location_name: string;
  theoretical: number;
  counted_qty: number | null;
  counted_by: number | null;
  counted_by_name: string | null;
  counted_at: string | null;
}

/** Lignes du périmètre : stock > 0 du périmètre ∪ lignes comptées ; théorique = stock courant. */
const LINES_SQL = `
WITH keys AS (
  SELECT lot_id, location_id FROM stock_lines
   WHERE quantity > 0 AND (:loc IS NULL OR location_id = :loc)
  UNION
  SELECT lot_id, location_id FROM inventory_lines WHERE session_id = :sid
)
SELECT k.lot_id, p.id AS product_id, p.name AS product_name, l.lot_number, l.expiry_date,
       k.location_id, loc.name AS location_name,
       COALESCE(sl.quantity, 0) AS theoretical,
       il.counted_qty, il.counted_by, u.display_name AS counted_by_name, il.counted_at
  FROM keys k
  JOIN lots l ON l.id = k.lot_id
  JOIN products p ON p.id = l.product_id
  JOIN locations loc ON loc.id = k.location_id
  LEFT JOIN stock_lines sl ON sl.lot_id = k.lot_id AND sl.location_id = k.location_id
  LEFT JOIN inventory_lines il ON il.session_id = :sid AND il.lot_id = k.lot_id AND il.location_id = k.location_id
  LEFT JOIN users u ON u.id = il.counted_by
 ORDER BY p.name COLLATE NOCASE, p.id, COALESCE(l.expiry_date, '9999-12-31'), l.id, loc.name COLLATE NOCASE, k.location_id`;
const ONE_LINE_SQL = `
SELECT il.lot_id, p.id AS product_id, p.name AS product_name, l.lot_number, l.expiry_date,
       il.location_id, loc.name AS location_name,
       COALESCE((SELECT quantity FROM stock_lines s WHERE s.lot_id = il.lot_id AND s.location_id = il.location_id), 0) AS theoretical,
       il.counted_qty, il.counted_by, u.display_name AS counted_by_name, il.counted_at
  FROM inventory_lines il
  JOIN lots l ON l.id = il.lot_id
  JOIN products p ON p.id = l.product_id
  JOIN locations loc ON loc.id = il.location_id
  JOIN users u ON u.id = il.counted_by
 WHERE il.session_id = ? AND il.lot_id = ? AND il.location_id = ?`;

function toLine(r: LineRow): Line {
  return {
    lotId: r.lot_id,
    productId: r.product_id,
    productName: r.product_name,
    lotNumber: r.lot_number,
    expiryDate: r.expiry_date,
    locationId: r.location_id,
    locationName: r.location_name,
    theoreticalQty: r.theoretical,
    countedQty: r.counted_qty,
    difference: r.counted_qty === null ? null : r.counted_qty - r.theoretical,
    countedBy:
      r.counted_by === null ? null : { id: r.counted_by, displayName: r.counted_by_name ?? '' },
    countedAt: r.counted_at,
  };
}

function sessionLines(tx: Tx, s: SessionRow): LineRow[] {
  return tx.all<LineRow>(LINES_SQL, { loc: s.location_id, sid: s.id });
}

export function createInventoryService(deps: AppDeps) {
  const { withTx, read, audit, alerts, clock } = deps;

  return {
    create(actor: Actor, input: Out<typeof CreateInventoryInput>, ip: string): Summary {
      return withTx((tx) => {
        if (input.locationId !== null) {
          const loc = requireLocation(tx, input.locationId);
          if (loc.is_archived === 1)
            throw AppError.of('VALIDATION_ERROR', undefined, {
              fields: { locationId: 'Emplacement archivé' },
            });
        }
        // Chevauchement global ↔ emplacement (et doublon d'emplacement, aussi garanti par l'index).
        const conflict = tx.get<{ id: number }>(
          `SELECT id FROM inventory_sessions WHERE status = 'EN_COURS'
              AND (? IS NULL OR location_id IS NULL OR location_id = ?) LIMIT 1`,
          [input.locationId, input.locationId],
        );
        if (conflict) throw AppError.of('INVENTORY_ALREADY_OPEN', { inventoryId: conflict.id });
        const now = clock.now().toISOString();
        const id = tx.run(
          `INSERT INTO inventory_sessions (location_id, status, started_by, started_at)
           VALUES (?, 'EN_COURS', ?, ?)`,
          [input.locationId, actor.userId, now],
        ).lastInsertRowid;
        audit.record(tx, actor, {
          action: 'INVENTORY_STARTED',
          entityType: 'inventory',
          entityId: id,
          ip,
          data: { locationId: input.locationId },
        });
        return toSummary(requireSession(tx, id));
      });
    },

    list(q: Out<typeof InventoryListQuery>): Out<typeof InventoryList> {
      const status = q.status ?? null;
      const total = read.get<{ n: number }>(SESSION_COUNT, { status })?.n ?? 0;
      const items = read
        .all<SessionRow>(SESSION_LIST, {
          status,
          limit: q.pageSize,
          offset: (q.page - 1) * q.pageSize,
        })
        .map(toSummary);
      return { items, total, page: q.page, pageSize: q.pageSize };
    },

    detail(id: number): Out<typeof InventoryDetail> {
      const s = requireSession(read, id);
      return { ...toSummary(s), lines: sessionLines(read, s).map(toLine) };
    },

    putLine(actor: Actor, sessionId: number, input: Out<typeof PutInventoryLineInput>): Line {
      return withTx((tx) => {
        const s = requireSession(tx, sessionId);
        requireOpen(s);
        const location = requireLocation(tx, input.locationId);
        if (s.location_id !== null && s.location_id !== location.id)
          throw AppError.of('VALIDATION_ERROR', undefined, {
            fields: { locationId: 'Emplacement hors du périmètre de cet inventaire' },
          });
        const now = clock.now().toISOString();
        let lotId: number;
        if ('lotId' in input) {
          lotId = requireLot(tx, input.lotId).id;
        } else {
          const product = requireProduct(tx, input.productId);
          if (product.tracks_lot === 1 && input.lotNumber === '')
            throw AppError.of('LOT_REQUIRED', undefined, {
              fields: { lotNumber: 'Numéro de lot obligatoire' },
            });
          if (product.expiry_required === 1 && input.expiryDate === null)
            throw AppError.of('EXPIRY_REQUIRED', undefined, {
              fields: { expiryDate: 'Date de péremption obligatoire' },
            });
          lotId = findOrCreateLot(tx, product.id, input.lotNumber, input.expiryDate, now, now).id;
        }
        tx.run(
          `INSERT INTO inventory_lines (session_id, lot_id, location_id, counted_qty, counted_by, counted_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (session_id, lot_id, location_id)
           DO UPDATE SET counted_qty = excluded.counted_qty, counted_by = excluded.counted_by,
                         counted_at = excluded.counted_at`,
          [s.id, lotId, location.id, input.countedQty, actor.userId, now],
        );
        const row = tx.get<LineRow>(ONE_LINE_SQL, [s.id, lotId, location.id]);
        if (!row) throw new Error('Ligne d’inventaire introuvable après écriture');
        return toLine(row);
      });
    },

    validate(
      actor: Actor,
      sessionId: number,
      input: Out<typeof ValidateInventoryInput>,
      ip: string,
    ) {
      return withTx((tx) => {
        const s = requireSession(tx, sessionId);
        requireOpen(s);
        const now = clock.now().toISOString();
        const adjustments: { lotId: number; locationId: number; diff: number }[] = [];
        for (const line of sessionLines(tx, s)) {
          const target = line.counted_qty ?? (input.zeroUncounted ? 0 : null);
          if (target === null) continue;
          const diff = target - line.theoretical;
          if (diff !== 0)
            adjustments.push({ lotId: line.lot_id, locationId: line.location_id, diff });
        }

        const productIds = new Set<number>();
        const operationIds: string[] = [];
        adjustments.forEach((a, i) => {
          if (i % LINES_PER_OPERATION === 0) operationIds.push(randomUUID());
          const m: NewMovement = {
            operationId: operationIds[operationIds.length - 1]!,
            lineNo: (i % LINES_PER_OPERATION) + 1,
            type: 'REGULARISATION',
            lotId: a.lotId,
            from: a.diff < 0 ? a.locationId : null,
            to: a.diff > 0 ? a.locationId : null,
            quantity: Math.abs(a.diff),
            reason: 'INVENTAIRE',
            note: null,
            inventorySessionId: s.id,
            userId: actor.userId,
            occurredAt: now,
            createdAt: now,
          };
          insertMovement(tx, m);
          const lot = getLot(tx, a.lotId);
          if (lot) productIds.add(lot.product_id);
        });

        tx.run(
          `UPDATE inventory_sessions SET status = 'VALIDEE', zero_uncounted = ?, closed_by = ?, closed_at = ?
            WHERE id = ?`,
          [input.zeroUncounted ? 1 : 0, actor.userId, now, s.id],
        );
        alerts.onStockChanged(tx, [...productIds]);
        audit.record(tx, actor, {
          action: 'INVENTORY_VALIDATED',
          entityType: 'inventory',
          entityId: s.id,
          ip,
          data: {
            zeroUncounted: input.zeroUncounted,
            movementsCreated: adjustments.length,
            operationIds,
          },
        });
        return { movementsCreated: adjustments.length };
      });
    },

    cancel(actor: Actor, sessionId: number, ip: string): void {
      withTx((tx) => {
        const s = requireSession(tx, sessionId);
        if (actor.role !== 'admin' && s.started_by !== actor.userId) throw AppError.of('FORBIDDEN');
        requireOpen(s);
        const now = clock.now().toISOString();
        tx.run(
          `UPDATE inventory_sessions SET status = 'ANNULEE', closed_by = ?, closed_at = ? WHERE id = ?`,
          [actor.userId, now, s.id],
        );
        audit.record(tx, actor, {
          action: 'INVENTORY_CANCELLED',
          entityType: 'inventory',
          entityId: s.id,
          ip,
          data: { countedLines: s.counted_lines },
        });
      });
    },
  };
}
