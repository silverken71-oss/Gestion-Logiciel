/**
 * Contrôles de trousse (EF-61, décision client 8.4-2 : validation par UNE seule personne,
 * nom + date tracés). Le contrôle est immuable (triggers no_update/no_delete).
 *
 * Une ligne est conforme si la quantité présente déclarée atteint la cible ET qu'aucun lot périmé
 * de ce produit n'est en stock dans la trousse. Le contenu attendu (kit_items) est géré par le
 * catalogue (WP2) ; ce module ne fait que le lire.
 */
import { KIT_LOCATION_TYPES, type LocationType } from '@gestion-stock/shared';
import type { z } from 'zod';
import type {
  CreateKitCheckInput,
  KitCheck,
  KitCheckList,
  KitCheckPreparation,
} from '@gestion-stock/shared/schemas/kits';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import type { Actor } from '../../types.js';
import { cabinetTimezone, localDate } from '../stock/dates.js';
import { requireLocation } from '../stock/repo.js';

type Out<T extends z.ZodType> = z.output<T>;

const KIT_TYPES: ReadonlySet<LocationType> = new Set(KIT_LOCATION_TYPES);

interface KitLineRow {
  product_id: number;
  product_name: string;
  target_qty: number;
  present: number;
  nearest_expiry: string | null;
  expired_qty: number;
}

const KIT_LINES_SQL = `
SELECT k.product_id, p.name AS product_name, k.target_qty,
       COALESCE((SELECT SUM(s.quantity) FROM stock_lines s JOIN lots l ON l.id = s.lot_id
                  WHERE s.location_id = k.location_id AND l.product_id = k.product_id AND s.quantity > 0), 0) AS present,
       (SELECT MIN(l.expiry_date) FROM stock_lines s JOIN lots l ON l.id = s.lot_id
         WHERE s.location_id = k.location_id AND l.product_id = k.product_id AND s.quantity > 0) AS nearest_expiry,
       COALESCE((SELECT SUM(s.quantity) FROM stock_lines s JOIN lots l ON l.id = s.lot_id
                  WHERE s.location_id = k.location_id AND l.product_id = k.product_id AND s.quantity > 0
                    AND l.expiry_date IS NOT NULL AND l.expiry_date < :today), 0) AS expired_qty
  FROM kit_items k JOIN products p ON p.id = k.product_id
 WHERE k.location_id = :loc
 ORDER BY p.name COLLATE NOCASE, p.id`;

function requireKit(tx: Tx, locationId: number): void {
  const loc = requireLocation(tx, locationId, 'id');
  if (!KIT_TYPES.has(loc.type))
    throw AppError.of('VALIDATION_ERROR', undefined, {
      fields: { id: 'Cet emplacement n’est pas une trousse' },
    });
}

function lastCheckAt(tx: Tx, locationId: number): string | null {
  return (
    tx.get<{ t: string | null }>(
      'SELECT MAX(checked_at) AS t FROM kit_checks WHERE location_id = ?',
      [locationId],
    )?.t ?? null
  );
}

export function createKitCheckService(deps: AppDeps) {
  const { withTx, read, audit, alerts, clock } = deps;

  function kitLines(tx: Tx, locationId: number): KitLineRow[] {
    const today = localDate(clock.now(), cabinetTimezone(tx));
    return tx.all<KitLineRow>(KIT_LINES_SQL, { loc: locationId, today });
  }

  return {
    prepare(locationId: number): Out<typeof KitCheckPreparation> {
      requireKit(read, locationId);
      return {
        locationId,
        lastCheckAt: lastCheckAt(read, locationId),
        lines: kitLines(read, locationId).map((r) => ({
          productId: r.product_id,
          productName: r.product_name,
          expectedQty: r.target_qty,
          presentQty: r.present,
          nearestExpiry: r.nearest_expiry,
          hasExpired: r.expired_qty > 0,
        })),
      };
    },

    create(
      actor: Actor,
      locationId: number,
      input: Out<typeof CreateKitCheckInput>,
      ip: string,
    ): Out<typeof KitCheck> {
      return withTx((tx) => {
        requireKit(tx, locationId);
        const expected = kitLines(tx, locationId);
        const declared = new Map<number, number>();
        for (const [i, l] of input.lines.entries()) {
          if (declared.has(l.productId))
            throw AppError.of('VALIDATION_ERROR', undefined, {
              fields: { [`lines.${i}.productId`]: 'Produit en double' },
            });
          declared.set(l.productId, l.presentQty);
        }
        const expectedIds = new Set(expected.map((e) => e.product_id));
        for (const [i, l] of input.lines.entries()) {
          if (!expectedIds.has(l.productId))
            throw AppError.of('VALIDATION_ERROR', undefined, {
              fields: {
                [`lines.${i}.productId`]: 'Produit absent du contenu attendu de la trousse',
              },
            });
        }
        const missing = expected.filter((e) => !declared.has(e.product_id));
        if (missing.length > 0)
          throw AppError.of(
            'VALIDATION_ERROR',
            { missingProductIds: missing.map((m) => m.product_id) },
            { fields: { lines: 'Chaque produit attendu doit être contrôlé' } },
          );

        const lines = expected.map((e) => {
          const presentQty = declared.get(e.product_id) ?? 0;
          return {
            productId: e.product_id,
            productName: e.product_name,
            expectedQty: e.target_qty,
            presentQty,
            nearestExpiry: e.nearest_expiry,
            conforming: presentQty >= e.target_qty && e.expired_qty === 0,
          };
        });
        const result = lines.every((l) => l.conforming) ? 'CONFORME' : 'NON_CONFORME';
        const now = clock.now().toISOString();
        const note = input.note ? input.note : null;
        const id = tx.run(
          'INSERT INTO kit_checks (location_id, user_id, checked_at, result, note) VALUES (?, ?, ?, ?, ?)',
          [locationId, actor.userId, now, result, note],
        ).lastInsertRowid;
        for (const l of lines) {
          tx.run(
            `INSERT INTO kit_check_lines (check_id, product_id, expected_qty, present_qty, nearest_expiry, conforming)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [id, l.productId, l.expectedQty, l.presentQty, l.nearestExpiry, l.conforming ? 1 : 0],
          );
        }
        // Recalcul ciblé : CONTROLE_TROUSSE_RETARD / TROUSSE_INCOMPLETE (WP4).
        alerts.onStockChanged(
          tx,
          lines.map((l) => l.productId),
        );
        audit.record(tx, actor, {
          action: 'KIT_CHECK_DONE',
          entityType: 'kit_check',
          entityId: id,
          ip,
          data: {
            locationId,
            result,
            nonConforming: lines.filter((l) => !l.conforming).map((l) => l.productId),
          },
        });
        const user = tx.get<{ display_name: string }>(
          'SELECT display_name FROM users WHERE id = ?',
          [actor.userId],
        );
        return {
          id,
          locationId,
          user: { id: actor.userId, displayName: user?.display_name ?? '' },
          checkedAt: now,
          result,
          note,
          lines,
        };
      });
    },

    list(locationId: number): Out<typeof KitCheckList> {
      requireKit(read, locationId);
      return read
        .all<{
          id: number;
          user_id: number;
          display_name: string;
          checked_at: string;
          result: 'CONFORME' | 'NON_CONFORME';
          note: string | null;
        }>(
          `SELECT c.id, c.user_id, u.display_name, c.checked_at, c.result, c.note
             FROM kit_checks c JOIN users u ON u.id = c.user_id
            WHERE c.location_id = ? ORDER BY c.checked_at DESC, c.id DESC LIMIT 200`,
          [locationId],
        )
        .map((r) => ({
          id: r.id,
          locationId,
          user: { id: r.user_id, displayName: r.display_name },
          checkedAt: r.checked_at,
          result: r.result,
          note: r.note,
        }));
    },
  };
}
