import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkIntegrity } from '../../src/db/integrity.js';
import { createStockEnv, opId, receive, type StockEnv } from './setup.js';

let env: StockEnv;
beforeEach(async () => {
  env = await createStockEnv();
});
afterEach(async () => {
  await env.t.close();
});

const INV = '/api/v1/inventories';

interface Line {
  lotId: number;
  locationId: number;
  theoreticalQty: number;
  countedQty: number | null;
  difference: number | null;
}

async function start(locationId: number | null): Promise<number> {
  const res = await env.post(INV, { locationId });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: number }>().id;
}

describe('inventaires (EF-40 à EF-43)', () => {
  it('session par emplacement : comptage, écarts, validation par régularisations INVENTAIRE', async () => {
    const a = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 10,
    });
    const b = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 4,
      lotNumber: 'M1',
      expiryDate: '2027-05-31',
    });
    const other = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 3,
    });
    const id = await start(env.ids.reserve);

    let res = await env.put(`${INV}/${id}/lines`, {
      lotId: a,
      locationId: env.ids.reserve,
      countedQty: 7,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ theoreticalQty: 10, countedQty: 7, difference: -3 });
    // Ré-écriture (upsert) puis lot inconnu créé à la volée (produit, numéro, péremption).
    await env.put(`${INV}/${id}/lines`, { lotId: a, locationId: env.ids.reserve, countedQty: 8 });
    res = await env.put(`${INV}/${id}/lines`, {
      productId: env.ids.med,
      lotNumber: 'M2',
      expiryDate: '2027-08-31',
      locationId: env.ids.reserve,
      countedQty: 2,
    });
    expect(res.json()).toMatchObject({ theoreticalQty: 0, countedQty: 2, difference: 2 });
    const newLot = res.json<Line>().lotId;
    // Hors périmètre.
    res = await env.put(`${INV}/${id}/lines`, {
      lotId: other,
      locationId: env.ids.soin,
      countedQty: 1,
    });
    expect(res.statusCode).toBe(400);
    // Lot obligatoire pour un produit suivi par lot.
    res = await env.put(`${INV}/${id}/lines`, {
      productId: env.ids.med,
      lotNumber: '',
      expiryDate: '2027-08-31',
      locationId: env.ids.reserve,
      countedQty: 1,
    });
    expect(res.json().error.code).toBe('LOT_REQUIRED');

    // Survit à la fermeture du navigateur : l'état est en base.
    res = await env.httpGet(`${INV}/${id}`);
    const detail = res.json<{ countedLines: number; lines: Line[] }>();
    expect(detail.countedLines).toBe(2);
    expect(
      detail.lines.map((l) => [l.lotId, l.theoreticalQty, l.countedQty, l.difference]),
    ).toEqual(
      expect.arrayContaining([
        [a, 10, 8, -2],
        [b, 4, null, null],
        [newLot, 0, 2, 2],
      ]),
    );

    // Mouvement pendant le comptage : l'écart est recalculé sur le stock courant.
    await env.post('/api/v1/movements/exits', {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 1,
      reason: 'SOIN',
    });

    res = await env.post(`${INV}/${id}/validate`, { zeroUncounted: false, confirm: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ movementsCreated: 2 });
    expect(env.stock(a, env.ids.reserve)).toBe(8);
    expect(env.stock(newLot, env.ids.reserve)).toBe(2);
    expect(env.stock(b, env.ids.reserve)).toBe(4); // non compté : inchangé
    const regs = env.tx((tx) =>
      tx.all<{ reason: string; inventory_session_id: number }>(
        "SELECT reason, inventory_session_id FROM movements WHERE type = 'REGULARISATION'",
      ),
    );
    expect(regs).toEqual([
      { reason: 'INVENTAIRE', inventory_session_id: id },
      { reason: 'INVENTAIRE', inventory_session_id: id },
    ]);
    expect(env.alerts.onStockChanged).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.arrayContaining([env.ids.hygiene, env.ids.med]),
    );

    // Session verrouillée.
    res = await env.put(`${INV}/${id}/lines`, {
      lotId: a,
      locationId: env.ids.reserve,
      countedQty: 1,
    });
    expect(res.json().error.code).toBe('INVENTORY_CLOSED');
    res = await env.post(`${INV}/${id}/validate`, { zeroUncounted: false, confirm: true });
    expect(res.json().error.code).toBe('INVENTORY_CLOSED');
    res = await env.httpGet(`${INV}?status=VALIDEE`);
    expect(res.json()).toMatchObject({
      total: 1,
      items: [{ id, status: 'VALIDEE', closedBy: { id: env.ids.user } }],
    });
    expect(checkIntegrity(env.t.testDb.db).ok).toBe(true);
  });

  it('option « non comptés = zéro » avec confirmation explicite (EF-43)', async () => {
    const a = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 5,
    });
    const b = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 2,
    });
    const id = await start(null);
    let res = await env.post(`${INV}/${id}/validate`, { zeroUncounted: true });
    expect(res.statusCode).toBe(400);
    res = await env.post(`${INV}/${id}/validate`, { zeroUncounted: true, confirm: true });
    expect(res.json()).toEqual({ movementsCreated: 2 });
    expect([env.stock(a, env.ids.reserve), env.stock(b, env.ids.soin)]).toEqual([0, 0]);
  });

  it('une seule session ouverte : globale et par emplacement exclusives', async () => {
    const id = await start(env.ids.reserve);
    let res = await env.post(INV, { locationId: env.ids.reserve });
    expect(res.json().error.code).toBe('INVENTORY_ALREADY_OPEN');
    res = await env.post(INV, { locationId: null });
    expect(res.json().error.code).toBe('INVENTORY_ALREADY_OPEN');
    await start(env.ids.soin);
    res = await env.post(INV, { locationId: 9999 });
    expect(res.statusCode).toBe(404);
    await env.post(`${INV}/${id}/cancel`, undefined);
    expect((await env.httpGet(`${INV}?status=EN_COURS`)).json().total).toBe(1);
  });

  it('annulation : auteur ou admin uniquement ; inconnue → 404', async () => {
    const id = await start(env.ids.reserve);
    env.as('other');
    let res = await env.req({ method: 'POST', url: `${INV}/${id}/cancel` });
    expect(res.statusCode).toBe(403);
    env.as('admin');
    res = await env.req({ method: 'POST', url: `${INV}/${id}/cancel` });
    expect(res.statusCode).toBe(204);
    res = await env.req({ method: 'POST', url: `${INV}/${id}/cancel` });
    expect(res.json().error.code).toBe('INVENTORY_CLOSED');
    expect((await env.httpGet(`${INV}/424242`)).statusCode).toBe(404);
    const audit = env.tx((tx) =>
      tx.all<{ action: string }>(
        "SELECT action FROM audit_log WHERE action LIKE 'INVENTORY_%' ORDER BY id",
      ),
    );
    expect(audit.map((a) => a.action)).toEqual(['INVENTORY_STARTED', 'INVENTORY_CANCELLED']);
  });

  it('anonyme : 401 sur toutes les routes d’inventaire', async () => {
    env.as(null);
    expect((await env.httpGet(INV)).statusCode).toBe(401);
    expect((await env.post(INV, { locationId: null })).statusCode).toBe(401);
  });
});

describe('contrôles de trousse (EF-61, validation par une seule personne)', () => {
  const KIT = (id: number) => `/api/v1/locations/${id}/kit-checks`;

  beforeEach(() => {
    env.tx((tx) => {
      tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, 2)', [
        env.ids.kit,
        env.ids.hygiene,
      ]);
      tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, 1)', [
        env.ids.kit,
        env.ids.med,
      ]);
    });
  });

  it('préparation : attendu vs présent, péremption la plus proche, lot périmé signalé', async () => {
    await receive(env, { productId: env.ids.hygiene, locationId: env.ids.kit, quantity: 2 });
    await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.kit,
      quantity: 1,
      lotNumber: 'P',
      expiryDate: '2026-11-01',
    });
    const res = await env.httpGet(`${KIT(env.ids.kit)}/prepare`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      locationId: env.ids.kit,
      lastCheckAt: null,
      lines: [
        {
          productId: env.ids.hygiene,
          productName: 'Gants nitrile',
          expectedQty: 2,
          presentQty: 2,
          nearestExpiry: null,
          hasExpired: false,
        },
        {
          productId: env.ids.med,
          productName: 'Paracétamol 500 mg',
          expectedQty: 1,
          presentQty: 1,
          nearestExpiry: '2026-11-01',
          hasExpired: true,
        },
      ],
    });
  });

  it('validation datée et signée par l’utilisateur ; non conforme si manque ou périmé', async () => {
    await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.kit,
      quantity: 1,
      lotNumber: 'P',
      expiryDate: '2026-11-01',
    });
    let res = await env.post(KIT(env.ids.kit), {
      lines: [
        { productId: env.ids.hygiene, presentQty: 2 },
        { productId: env.ids.med, presentQty: 1 },
      ],
      note: 'RAS',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      result: 'NON_CONFORME',
      user: { id: env.ids.user, displayName: 'Infirmière' },
      checkedAt: '2026-11-27T08:00:00.000Z',
      lines: [
        { productId: env.ids.hygiene, conforming: true },
        { productId: env.ids.med, conforming: false },
      ],
    });
    expect(env.alerts.onStockChanged).toHaveBeenLastCalledWith(expect.anything(), [
      env.ids.hygiene,
      env.ids.med,
    ]);

    env.tx((tx) => tx.run('DELETE FROM kit_items WHERE product_id = ?', [env.ids.med]));
    env.t.clock.advance(60_000);
    res = await env.post(KIT(env.ids.kit), {
      lines: [{ productId: env.ids.hygiene, presentQty: 3 }],
    });
    expect(res.json().result).toBe('CONFORME');

    res = await env.httpGet(KIT(env.ids.kit));
    expect(res.json<{ result: string }[]>().map((c) => c.result)).toEqual([
      'CONFORME',
      'NON_CONFORME',
    ]);
    res = await env.httpGet(`${KIT(env.ids.kit)}/prepare`);
    expect(res.json().lastCheckAt).toBe('2026-11-27T08:01:00.000Z');
  });

  it('refuse produit manquant, en double ou hors contenu ; emplacement non trousse', async () => {
    let res = await env.post(KIT(env.ids.kit), {
      lines: [{ productId: env.ids.hygiene, presentQty: 2 }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual({ missingProductIds: [env.ids.med] });
    res = await env.post(KIT(env.ids.kit), {
      lines: [
        { productId: env.ids.hygiene, presentQty: 2 },
        { productId: env.ids.hygiene, presentQty: 2 },
      ],
    });
    expect(res.statusCode).toBe(400);
    res = await env.post(KIT(env.ids.kit), {
      lines: [
        { productId: env.ids.hygiene, presentQty: 2 },
        { productId: env.ids.med, presentQty: 1 },
        { productId: env.ids.vaccine, presentQty: 1 },
      ],
    });
    expect(res.statusCode).toBe(400);
    res = await env.httpGet(`${KIT(env.ids.reserve)}/prepare`);
    expect(res.statusCode).toBe(400);
    res = await env.httpGet(`${KIT(9999)}`);
    expect(res.statusCode).toBe(404);
    const n = env.tx((tx) => tx.get<{ n: number }>('SELECT count(*) AS n FROM kit_checks'));
    expect(n?.n).toBe(0);
  });
});
