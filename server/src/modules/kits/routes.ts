/** Contenu attendu des trousses (EF-60). Les contrôles de trousse relèvent de WP3. */
import { KIT_LOCATION_TYPES, routes } from '@gestion-stock/shared';
import type { ModuleRegistrar } from '../index.js';
import type { AppDeps } from '../../app.js';
import type { Tx } from '../../db/tx.js';
import { AppError } from '../../errors.js';
import { registerRoute } from '../../http/register-route.js';

interface Item {
  productId: number;
  productName: string;
  targetQty: number;
}

function requireKit(tx: Tx, locationId: number): void {
  const loc = tx.get<{ type: string }>('SELECT type FROM locations WHERE id = ?', [locationId]);
  if (!loc) throw AppError.of('NOT_FOUND');
  if (!(KIT_LOCATION_TYPES as readonly string[]).includes(loc.type)) {
    throw AppError.of('VALIDATION_ERROR', undefined, {
      message: 'Cet emplacement n’est pas une trousse.',
    });
  }
}

function items(tx: Tx, locationId: number): Item[] {
  return tx
    .all<{ product_id: number; name: string; target_qty: number }>(
      `SELECT k.product_id, p.name, k.target_qty FROM kit_items k
       JOIN products p ON p.id = k.product_id
       WHERE k.location_id = ? ORDER BY p.name_search, p.id`,
      [locationId],
    )
    .map((r) => ({ productId: r.product_id, productName: r.name, targetQty: r.target_qty }));
}

export const registerKitRoutes: ModuleRegistrar = (app, deps: AppDeps) => {
  registerRoute(app, routes.getKitItems, (c) => {
    requireKit(deps.read, c.params.id);
    return items(deps.read, c.params.id);
  });

  registerRoute(app, routes.putKitItems, (c) => {
    const locationId = c.params.id;
    return deps.withTx((tx) => {
      requireKit(tx, locationId);
      for (const it of c.body.items) {
        const p = tx.get<{ is_archived: number }>('SELECT is_archived FROM products WHERE id = ?', [
          it.productId,
        ]);
        if (!p || p.is_archived === 1) {
          throw AppError.of('VALIDATION_ERROR', undefined, {
            fields: { items: `Produit ${it.productId} inconnu ou archivé` },
          });
        }
      }
      const before = items(tx, locationId);
      tx.run('DELETE FROM kit_items WHERE location_id = ?', [locationId]);
      for (const it of c.body.items) {
        tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, ?)', [
          locationId,
          it.productId,
          it.targetQty,
        ]);
      }
      const after = items(tx, locationId);
      const brief = (l: Item[]): Array<{ productId: number; targetQty: number }> =>
        l.map((i) => ({ productId: i.productId, targetQty: i.targetQty }));
      deps.audit.record(tx, c.actor, {
        action: 'KIT_ITEMS_UPDATED',
        entityType: 'location',
        entityId: locationId,
        ip: c.ip,
        data: { before: brief(before), after: brief(after) },
      });
      const touched = [...new Set([...before, ...after].map((i) => i.productId))];
      deps.alerts.onStockChanged(tx, touched);
      return after;
    });
  });
};
