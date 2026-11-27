import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';
import type { Tx } from '../../src/db/tx.js';

interface Row {
  id: number;
  type: string;
  dedup_key: string;
  status: string;
  severity: string;
  tier_days: number | null;
  first_detected_at: string;
  last_changed_at: string;
  last_detected_at: string;
  resolved_at: string | null;
}

const DAY = 86_400_000;

describe('moteur d’alertes (reconcile, onStockChanged)', () => {
  let t: TestApp;
  let userId: number;
  let reserve: number;

  beforeEach(async () => {
    t = await createTestApp();
    ({ userId, reserve } = t.deps.withTx((tx) => ({
      userId: insertUser(tx, { role: 'admin' }),
      reserve: insertLocation(tx, { name: 'Réserve' }),
    })));
  });
  afterEach(async () => {
    await t.close();
  });

  const rows = (): Row[] => t.deps.read.all<Row>('SELECT * FROM alerts ORDER BY id');
  const active = (): Row[] => rows().filter((r) => r.status === 'ACTIVE');

  /** Entrée de stock + recalcul ciblé dans la même transaction (comme WP3). */
  function receive(tx: Tx, productId: number, lotId: number, quantity: number, to = reserve) {
    insertMovement(tx, { type: 'ENTREE', lotId, userId, quantity, to });
    t.deps.alerts.onStockChanged(tx, [productId]);
  }
  function exit(tx: Tx, productId: number, lotId: number, quantity: number, from = reserve) {
    insertMovement(tx, { type: 'SORTIE', lotId, userId, quantity, from, reason: 'SOIN' });
    t.deps.alerts.onStockChanged(tx, [productId]);
  }

  it('crée, déduplique puis résout une rupture, et recrée une ligne si elle réapparaît', () => {
    const { p, lot } = t.deps.withTx((tx) => {
      const p = insertProduct(tx, { createdBy: userId, lowThreshold: 2 });
      return { p, lot: insertLot(tx, { productId: p }) };
    });
    t.deps.withTx((tx) => t.deps.alerts.onStockChanged(tx, [p]));
    t.deps.withTx((tx) => t.deps.alerts.onStockChanged(tx, [p]));
    expect(active().map((r) => r.dedup_key)).toEqual([`RUPTURE|p:${p}`]);

    t.deps.withTx((tx) => receive(tx, p, lot, 5));
    expect(active()).toEqual([]);
    expect(rows()[0]).toMatchObject({ status: 'RESOLUE' });
    expect(rows()[0]?.resolved_at).not.toBeNull();

    t.deps.withTx((tx) => exit(tx, p, lot, 4));
    expect(active().map((r) => r.type)).toEqual(['STOCK_BAS']);
    t.deps.withTx((tx) => exit(tx, p, lot, 1));
    expect(active().map((r) => r.type)).toEqual(['RUPTURE']);
    expect(rows().filter((r) => r.type === 'RUPTURE')).toHaveLength(2);
  });

  it('aggravation de palier met à jour la même alerte et last_changed_at', () => {
    const { p, lot } = t.deps.withTx((tx) => {
      const p = insertProduct(tx, { createdBy: userId });
      return { p, lot: insertLot(tx, { productId: p, lotNumber: 'A1', expiryDate: '2027-01-20' }) };
    });
    t.deps.withTx((tx) => receive(tx, p, lot, 3));
    const first = active()[0]!;
    expect(first).toMatchObject({ type: 'PEREMPTION_PROCHE', tier_days: 90, severity: 'info' });

    t.clock.advance(40 * DAY); // 2027-01-06 : 14 jours restants → palier 30
    t.deps.withTx((tx) => t.deps.alerts.recomputeAll(tx));
    const second = active()[0]!;
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ tier_days: 30, severity: 'warning' });
    expect(second.last_changed_at > first.last_changed_at).toBe(true);

    t.clock.advance(15 * DAY); // 2027-01-21 : périmé → résolution + nouvelle alerte PERIME
    const r = t.deps.withTx((tx) => t.deps.alerts.recomputeAll(tx));
    // Le lot périmé ne compte plus dans Q : le produit (déjà approvisionné) passe aussi en rupture.
    expect(r).toEqual({ created: 2, updated: 0, resolved: 1 });
    expect(
      active()
        .map((a) => a.type)
        .sort(),
    ).toEqual(['PERIME', 'RUPTURE']);
  });

  it('atténuation (paliers modifiés) : mise à jour sans toucher last_changed_at', () => {
    const { p, lot } = t.deps.withTx((tx) => {
      const p = insertProduct(tx, { createdBy: userId });
      return { p, lot: insertLot(tx, { productId: p, expiryDate: '2026-12-20' }) };
    });
    t.deps.withTx((tx) => receive(tx, p, lot, 1));
    const before = active()[0]!;
    expect(before.tier_days).toBe(30);

    t.clock.advance(60_000);
    t.deps.withTx((tx) => {
      tx.run(`UPDATE settings SET value_json = '[90,60]' WHERE key = 'expiryTiers'`);
      t.deps.alerts.recomputeAll(tx);
    });
    const after = active()[0]!;
    expect(after.id).toBe(before.id);
    expect(after).toMatchObject({ tier_days: 60, severity: 'info' });
    expect(after.last_changed_at).toBe(before.last_changed_at);
    expect(after.last_detected_at > before.last_detected_at).toBe(true);
  });

  it('recalcul ciblé : ne résout pas les alertes des autres produits', () => {
    const { p1, p2, lot1 } = t.deps.withTx((tx) => {
      const p1 = insertProduct(tx, { name: 'A', createdBy: userId, lowThreshold: 1 });
      const p2 = insertProduct(tx, { name: 'B', createdBy: userId, lowThreshold: 1 });
      return { p1, p2, lot1: insertLot(tx, { productId: p1 }) };
    });
    t.deps.withTx((tx) => t.deps.alerts.recomputeAll(tx));
    expect(active()).toHaveLength(2);
    t.deps.withTx((tx) => receive(tx, p1, lot1, 10));
    expect(active().map((r) => r.dedup_key)).toEqual([`RUPTURE|p:${p2}`]);
  });

  it('produit archivé : ses alertes sont résolues', () => {
    const p = t.deps.withTx((tx) => insertProduct(tx, { createdBy: userId, lowThreshold: 1 }));
    t.deps.withTx((tx) => t.deps.alerts.recomputeAll(tx));
    expect(active()).toHaveLength(1);
    t.deps.withTx((tx) => {
      tx.run('UPDATE products SET is_archived = 1 WHERE id = ?', [p]);
      t.deps.alerts.onStockChanged(tx, [p]);
    });
    expect(active()).toEqual([]);
  });

  it('trousses : contrôle en retard et contenu incomplet', () => {
    const { kit, p, lot } = t.deps.withTx((tx) => {
      const kit = tx.run(
        `INSERT INTO locations (name, type, check_period_days, created_at) VALUES ('Trousse', 'trousse_urgence', 7, ?)`,
        ['2026-11-01T00:00:00.000Z'],
      ).lastInsertRowid;
      const p = insertProduct(tx, { createdBy: userId, name: 'Adrénaline' });
      tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, 2)', [
        kit,
        p,
      ]);
      return { kit, p, lot: insertLot(tx, { productId: p }) };
    });
    t.deps.withTx((tx) => t.deps.alerts.recomputeAll(tx));
    expect(
      active()
        .map((r) => r.dedup_key)
        .sort(),
    ).toEqual([`CONTROLE_TROUSSE_RETARD|loc:${kit}`, `TROUSSE_INCOMPLETE|loc:${kit}|p:${p}`]);

    // Réassort ciblé : la trousse incomplète est résolue, le contrôle reste dû.
    t.deps.withTx((tx) => receive(tx, p, lot, 2, kit));
    expect(active().map((r) => r.type)).toEqual(['CONTROLE_TROUSSE_RETARD']);

    t.deps.withTx((tx) => {
      tx.run(
        `INSERT INTO kit_checks (location_id, user_id, checked_at, result) VALUES (?, ?, ?, 'CONFORME')`,
        [kit, userId, t.clock.now().toISOString()],
      );
      t.deps.alerts.recomputeAll(tx);
    });
    expect(active()).toEqual([]);
  });

  it('onStockChanged dans une transaction annulée ne laisse aucune alerte', () => {
    const p = t.deps.withTx((tx) => insertProduct(tx, { createdBy: userId, lowThreshold: 1 }));
    expect(() =>
      t.deps.withTx((tx) => {
        t.deps.alerts.onStockChanged(tx, [p]);
        throw new Error('rollback');
      }),
    ).toThrow('rollback');
    expect(rows()).toEqual([]);
  });
});

describe('routes /alerts', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
    t.deps.withTx((tx) => {
      const u = insertUser(tx, { role: 'admin' });
      insertProduct(tx, { createdBy: u, lowThreshold: 3, name: 'Compresses' });
      t.deps.alerts.recomputeAll(tx);
    });
  });
  afterEach(async () => {
    await t.close();
  });

  it('anonyme refusé (401)', async () => {
    t.asUser(null);
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/alerts' });
    expect(res.statusCode).toBe(401);
  });

  it('liste filtrée et pastille pour un utilisateur', async () => {
    t.asUser({ userId: 1, role: 'user' });
    const list = await t.app.inject({ method: 'GET', url: '/api/v1/alerts?status=ACTIVE' });
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({
      type: 'RUPTURE',
      severity: 'critical',
      product: { name: 'Compresses' },
    });
    const none = await t.app.inject({ method: 'GET', url: '/api/v1/alerts?type=PERIME' });
    expect(none.json().total).toBe(0);

    const summary = await t.app.inject({ method: 'GET', url: '/api/v1/alerts/summary' });
    expect(summary.json()).toEqual({ critical: 1, warning: 0, info: 0, byType: { RUPTURE: 1 } });
  });

  it('filtre invalide refusé (400)', async () => {
    t.asUser({ userId: 1, role: 'user' });
    const res = await t.app.inject({ method: 'GET', url: "/api/v1/alerts?type=X'--" });
    expect(res.statusCode).toBe(400);
  });

  it('recalcul réservé à l’admin', async () => {
    t.asUser({ userId: 1, role: 'user' });
    const denied = await t.app.inject({ method: 'POST', url: '/api/v1/alerts/recompute' });
    expect(denied.statusCode).toBe(403);
    t.asUser({ userId: 1, role: 'admin' });
    const ok = await t.app.inject({ method: 'POST', url: '/api/v1/alerts/recompute' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ created: 0, updated: 0, resolved: 0 });
  });
});
