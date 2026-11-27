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

const ENTRIES = '/api/v1/movements/entries';
const EXITS = '/api/v1/movements/exits';

interface Mv {
  id: number;
  type: string;
  occurredAt: string;
  quantity: number;
  fefoOverride: boolean;
  lot: { id: number; lotNumber: string; expiryDate: string | null };
  cancelsMovementId: number | null;
  cancelledByMovementId: number | null;
  user: { id: number };
}
const movements = (res: { json(): unknown }): Mv[] => (res.json() as { movements: Mv[] }).movements;

describe('entrées (EF-32, EF-39, EF-14, EF-12, EF-65)', () => {
  it('10 lignes en une seule transaction, mouvements ENTREE et stock augmenté', async () => {
    const lines = Array.from({ length: 10 }, (_, i) => ({
      productId: env.ids.med,
      locationId: env.ids.reserve,
      lotNumber: `L${i}`,
      expiryDate: '2027-06-30',
      quantity: i + 1,
      unit: 'stock',
    }));
    const res = await env.post(ENTRIES, { operationId: opId(), lines });
    expect(res.statusCode).toBe(201);
    const mv = movements(res);
    expect(mv).toHaveLength(10);
    expect(mv.every((m) => m.type === 'ENTREE')).toBe(true);
    expect(env.stock(mv[9]!.lot.id, env.ids.reserve)).toBe(10);
    expect(env.alerts.onStockChanged).toHaveBeenCalledWith(expect.anything(), [env.ids.med]);
    const audit = env.tx((tx) =>
      tx.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'STOCK_OPERATION'"),
    );
    expect(audit?.n).toBe(1);
  });

  it('conditionnement : 2 boîtes de 10 donnent 20 unités (EF-14)', async () => {
    const res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [
        {
          productId: env.ids.med,
          locationId: env.ids.reserve,
          lotNumber: 'B1',
          expiryDate: '2027-01-31',
          quantity: 2,
          unit: 'pack',
        },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res)[0]!.quantity).toBe(20);
  });

  it('lot et péremption obligatoires selon le produit (EF-12), tout ou rien', async () => {
    const base = {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 1,
      unit: 'stock',
    };
    const ok = { ...base, lotNumber: 'A', expiryDate: '2027-01-31' };
    let res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [ok, { ...base, expiryDate: '2027-01-31' }],
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('LOT_REQUIRED');
    expect(res.json().error.fields).toHaveProperty('lines.1.lotNumber');
    res = await env.post(ENTRIES, { operationId: opId(), lines: [{ ...base, lotNumber: 'A' }] });
    expect(res.json().error.code).toBe('EXPIRY_REQUIRED');
    const count = env.tx((tx) => tx.get<{ n: number }>('SELECT count(*) AS n FROM movements'));
    expect(count?.n).toBe(0);
    // Produit sans suivi : ni lot ni date.
    res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [
        { productId: env.ids.hygiene, locationId: env.ids.reserve, quantity: 5, unit: 'stock' },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res)[0]!.lot).toMatchObject({ lotNumber: '', expiryDate: null });
  });

  it('réutilise le lot existant (produit, numéro, péremption)', async () => {
    const a = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 2,
      lotNumber: 'X',
      expiryDate: '2027-01-31',
    });
    const b = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 3,
      lotNumber: 'X',
      expiryDate: '2027-01-31',
    });
    expect(a).toBe(b);
  });

  it('chaîne du froid hors frigo : avertissement bloquant puis confirmation (EF-65)', async () => {
    const line = {
      productId: env.ids.vaccine,
      locationId: env.ids.reserve,
      lotNumber: 'V1',
      expiryDate: '2027-01-31',
      quantity: 1,
      unit: 'stock',
    };
    let res = await env.post(ENTRIES, { operationId: opId(), lines: [line] });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({
      code: 'COLD_CHAIN_CONFIRMATION_REQUIRED',
      details: { lines: [0] },
    });
    res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ ...line, locationId: env.ids.frigo }],
    });
    expect(res.statusCode).toBe(201);
    res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ ...line, confirmColdChain: true }],
    });
    expect(res.statusCode).toBe(201);
  });

  it('refuse emplacement archivé, produit inconnu, date de réception future, champ inconnu', async () => {
    env.tx((tx) => tx.run('UPDATE locations SET is_archived = 1 WHERE id = ?', [env.ids.soin]));
    const base = {
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 1,
      unit: 'stock',
    };
    let res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ ...base, locationId: env.ids.soin }],
    });
    expect(res.statusCode).toBe(400);
    res = await env.post(ENTRIES, { operationId: opId(), lines: [{ ...base, productId: 9999 }] });
    expect(res.statusCode).toBe(404);
    res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ ...base, receivedAt: '2026-12-31' }],
    });
    expect(res.statusCode).toBe(400);
    res = await env.post(ENTRIES, { operationId: opId(), lines: [{ ...base, patient: 'x' }] });
    expect(res.statusCode).toBe(400);
    res = await env.post(ENTRIES, { operationId: 'pas-un-uuid', lines: [base] });
    expect(res.statusCode).toBe(400);
    res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ ...base, receivedAt: '2026-11-20' }],
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res)[0]!.occurredAt.slice(0, 10)).toBe('2026-11-20');
  });

  it('anonyme : 401', async () => {
    env.as(null);
    const res = await env.post(ENTRIES, { operationId: opId(), lines: [] });
    expect(res.statusCode).toBe(401);
  });
});

describe('idempotence par operationId (§4.1)', () => {
  it('rejeu par le même utilisateur : 200 et même résultat, aucun doublon', async () => {
    const body = {
      operationId: opId(),
      lines: [
        { productId: env.ids.hygiene, locationId: env.ids.reserve, quantity: 4, unit: 'stock' },
      ],
    };
    const first = await env.post(ENTRIES, body);
    const second = await env.post(ENTRIES, body);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(env.stock(movements(first)[0]!.lot.id, env.ids.reserve)).toBe(4);
  });

  it('rejeu par un autre utilisateur ou pour une autre opération : 409', async () => {
    const operationId = opId();
    await env.post(ENTRIES, {
      operationId,
      lines: [
        { productId: env.ids.hygiene, locationId: env.ids.reserve, quantity: 4, unit: 'stock' },
      ],
    });
    env.as('other');
    let res = await env.post(ENTRIES, {
      operationId,
      lines: [
        { productId: env.ids.hygiene, locationId: env.ids.reserve, quantity: 4, unit: 'stock' },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('OPERATION_ID_CONFLICT');
    env.as('user');
    res = await env.post(EXITS, {
      operationId,
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 1,
      reason: 'SOIN',
    });
    expect(res.json().error.code).toBe('OPERATION_ID_CONFLICT');
  });

  it('rejeu concurrent : une seule application', async () => {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 5,
    });
    const body = {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 2,
      reason: 'SOIN',
    };
    const res = await Promise.all([
      env.post(EXITS, body),
      env.post(EXITS, body),
      env.post(EXITS, body),
    ]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 200, 201]);
    expect(env.stock(lot, env.ids.reserve)).toBe(3);
  });
});

describe('sorties FEFO (EF-33, EF-35, EF-36)', () => {
  async function twoLots(): Promise<{ early: number; late: number }> {
    const late = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 5,
      lotNumber: 'L27',
      expiryDate: '2027-03-31',
    });
    const early = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 5,
      lotNumber: 'L26',
      expiryDate: '2026-12-31',
    });
    return { early, late };
  }

  it('prélève le lot qui périme en premier', async () => {
    const { early, late } = await twoLots();
    const res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res).map((m) => [m.lot.id, m.quantity, m.fefoOverride])).toEqual([
      [early, 1, false],
    ]);
    expect(env.stock(late, env.ids.soin)).toBe(5);
  });

  it('répartit sur plusieurs lots (mêmes operationId, lignes successives)', async () => {
    const { early, late } = await twoLots();
    const res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 7,
      reason: 'SOIN',
    });
    expect(movements(res).map((m) => [m.lot.id, m.quantity])).toEqual([
      [early, 5],
      [late, 2],
    ]);
  });

  it('à date égale, entrée la plus ancienne d’abord', async () => {
    const first = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
    });
    env.t.clock.advance(3_600_000);
    env.tx((tx) =>
      tx.run(
        "INSERT INTO lots (product_id, lot_number, expiry_date, first_received_at, created_at) VALUES (?, 'Z', NULL, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')",
        [env.ids.hygiene],
      ),
    );
    const old = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
      lotNumber: 'Z',
    });
    const res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
    });
    expect(movements(res)[0]!.lot.id).toBe(old);
    expect(first).not.toBe(old);
  });

  it('stock insuffisant : 409 avec le disponible, aucun mouvement', async () => {
    await twoLots();
    const res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 11,
      reason: 'SOIN',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'STOCK_INSUFFICIENT',
      details: { available: 10 },
      message: 'Stock insuffisant : 10 disponibles',
    });
    const count = env.tx((tx) =>
      tx.get<{ n: number }>("SELECT count(*) AS n FROM movements WHERE type = 'SORTIE'"),
    );
    expect(count?.n).toBe(0);
  });

  it('lot imposé non FEFO : confirmation exigée puis dérogation tracée', async () => {
    const { early, late } = await twoLots();
    const body = {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
      lotId: late,
    };
    let res = await env.post(EXITS, { ...body, operationId: opId() });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({
      code: 'FEFO_OVERRIDE_CONFIRMATION_REQUIRED',
      details: { suggestedLotId: early },
    });
    res = await env.post(EXITS, { ...body, operationId: opId(), confirmFefoOverride: true });
    expect(res.statusCode).toBe(201);
    expect(movements(res)[0]!.fefoOverride).toBe(true);
    res = await env.post(EXITS, { ...body, operationId: opId(), lotId: early });
    expect(movements(res)[0]!.fefoOverride).toBe(false);
  });

  it('lots périmés : exclus du FEFO, sortie motif « Périmé » uniquement', async () => {
    const expired = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 3,
      lotNumber: 'OLD',
      expiryDate: '2026-11-26',
    });
    const valid = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 3,
      lotNumber: 'NEW',
      expiryDate: '2027-11-26',
    });
    let res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
    });
    expect(movements(res)[0]!.lot.id).toBe(valid);
    res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
      lotId: expired,
    });
    expect(res.statusCode).toBe(400);
    res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 3,
      reason: 'PERIME',
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res).map((m) => m.lot.id)).toEqual([expired]);
    expect(env.stock(expired, env.ids.soin)).toBe(0);
    res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'PERIME',
    });
    expect(res.json().error).toMatchObject({
      code: 'STOCK_INSUFFICIENT',
      details: { available: 0, expiredOnly: true },
    });
  });

  it('lot d’un autre produit refusé ; motif hors liste refusé', async () => {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 3,
    });
    let res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
      lotId: lot,
    });
    expect(res.statusCode).toBe(400);
    res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'INVENTAIRE',
    });
    expect(res.statusCode).toBe(400);
  });

  it('aperçu FEFO', async () => {
    const { early, late } = await twoLots();
    const res = await env.post('/api/v1/movements/exits/preview', {
      productId: env.ids.med,
      locationId: env.ids.soin,
      quantity: 6,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      available: 10,
      allocation: [
        { lotId: early, lotNumber: 'L26', expiryDate: '2026-12-31', quantity: 5 },
        { lotId: late, lotNumber: 'L27', expiryDate: '2027-03-31', quantity: 1 },
      ],
    });
  });
});

describe('concurrence', () => {
  it('sorties simultanées sur les derniers articles : jamais de stock négatif', async () => {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 3,
    });
    const res = await Promise.all(
      Array.from({ length: 6 }, () =>
        env.post(EXITS, {
          operationId: opId(),
          productId: env.ids.hygiene,
          locationId: env.ids.soin,
          quantity: 1,
          reason: 'SOIN',
        }),
      ),
    );
    const codes = res.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 201, 201, 409, 409, 409]);
    expect(env.stock(lot, env.ids.soin)).toBe(0);
    expect(checkIntegrity(env.t.testDb.db).ok).toBe(true);
  });

  it('transfert et sortie simultanés du dernier article : un seul réussit', async () => {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
    });
    const res = await Promise.all([
      env.post('/api/v1/movements/transfers', {
        operationId: opId(),
        lotId: lot,
        fromLocationId: env.ids.soin,
        toLocationId: env.ids.reserve,
        quantity: 1,
      }),
      env.post(EXITS, {
        operationId: opId(),
        productId: env.ids.hygiene,
        locationId: env.ids.soin,
        quantity: 1,
        reason: 'SOIN',
      }),
    ]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(env.stock(lot, env.ids.soin)).toBe(0);
  });
});

describe('transferts (EF-34)', () => {
  it('atomique, conserve le lot ; insuffisant ; source = destination ; froid', async () => {
    const lot = await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 4,
      lotNumber: 'T',
      expiryDate: '2027-01-01',
    });
    let res = await env.post('/api/v1/movements/transfers', {
      operationId: opId(),
      lotId: lot,
      fromLocationId: env.ids.reserve,
      toLocationId: env.ids.soin,
      quantity: 3,
    });
    expect(res.statusCode).toBe(201);
    expect(movements(res)).toHaveLength(1);
    expect([env.stock(lot, env.ids.reserve), env.stock(lot, env.ids.soin)]).toEqual([1, 3]);
    res = await env.post('/api/v1/movements/transfers', {
      operationId: opId(),
      lotId: lot,
      fromLocationId: env.ids.reserve,
      toLocationId: env.ids.soin,
      quantity: 2,
    });
    expect(res.json().error).toMatchObject({
      code: 'STOCK_INSUFFICIENT',
      details: { available: 1 },
    });
    res = await env.post('/api/v1/movements/transfers', {
      operationId: opId(),
      lotId: lot,
      fromLocationId: env.ids.soin,
      toLocationId: env.ids.soin,
      quantity: 1,
    });
    expect(res.statusCode).toBe(400);

    const vac = await receive(env, {
      productId: env.ids.vaccine,
      locationId: env.ids.frigo,
      quantity: 2,
      lotNumber: 'V',
      expiryDate: '2027-01-01',
    });
    const body = {
      lotId: vac,
      fromLocationId: env.ids.frigo,
      toLocationId: env.ids.kit,
      quantity: 1,
    };
    res = await env.post('/api/v1/movements/transfers', { ...body, operationId: opId() });
    expect(res.json().error.code).toBe('COLD_CHAIN_CONFIRMATION_REQUIRED');
    res = await env.post('/api/v1/movements/transfers', {
      ...body,
      operationId: opId(),
      confirmColdChain: true,
    });
    expect(res.statusCode).toBe(201);
  });
});

describe('régularisations (admin)', () => {
  it('ajuste le stock à la quantité indiquée ; refusé à un utilisateur', async () => {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.reserve,
      quantity: 5,
    });
    const body = { lotId: lot, locationId: env.ids.reserve, newQuantity: 2, note: 'Recomptage' };
    let res = await env.post('/api/v1/movements/adjustments', { ...body, operationId: opId() });
    expect(res.statusCode).toBe(403);
    env.as('admin');
    res = await env.post('/api/v1/movements/adjustments', { ...body, operationId: opId() });
    expect(res.statusCode).toBe(201);
    expect(res.json().movements[0]).toMatchObject({
      type: 'REGULARISATION',
      reason: 'CORRECTION',
      quantity: 3,
      toLocation: null,
    });
    expect(env.stock(lot, env.ids.reserve)).toBe(2);
    res = await env.post('/api/v1/movements/adjustments', {
      ...body,
      newQuantity: 9,
      operationId: opId(),
    });
    expect(res.json().movements[0]).toMatchObject({ quantity: 7, fromLocation: null });
    expect(env.stock(lot, env.ids.reserve)).toBe(9);
    res = await env.post('/api/v1/movements/adjustments', {
      ...body,
      newQuantity: 9,
      operationId: opId(),
    });
    expect(res.statusCode).toBe(400);
    res = await env.post('/api/v1/movements/adjustments', {
      ...body,
      note: '',
      operationId: opId(),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('annulation par mouvement inverse (EF-37)', () => {
  async function exitOne(): Promise<{ lot: number; movementId: number }> {
    const lot = await receive(env, {
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 5,
    });
    const res = await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 2,
      reason: 'CASSE',
    });
    return { lot, movementId: movements(res)[0]!.id };
  }
  const cancel = (id: number) =>
    env.post(`/api/v1/movements/${id}/cancel`, { note: 'Erreur de saisie' });

  it('auteur < 24 h : mouvement inverse lié, original conservé', async () => {
    const { lot, movementId } = await exitOne();
    const res = await cancel(movementId);
    expect(res.statusCode).toBe(201);
    const inverse = movements(res)[0]!;
    expect(inverse).toMatchObject({
      type: 'ANNULATION',
      cancelsMovementId: movementId,
      quantity: 2,
    });
    expect(env.stock(lot, env.ids.soin)).toBe(5);
    const hist = await env.httpGet(`/api/v1/movements?lotId=${lot}&sort=createdAt`);
    const items = hist.json().items as Mv[];
    expect(items.find((m) => m.id === movementId)?.cancelledByMovementId).toBe(inverse.id);
    expect((await cancel(movementId)).json().error.code).toBe('ALREADY_CANCELLED');
    expect((await cancel(inverse.id)).json().error.code).toBe('INVALID_CANCELLATION');
    expect((await cancel(99999)).statusCode).toBe(404);
  });

  it('autre utilisateur ou > 24 h : 403 ; admin : autorisé', async () => {
    const { movementId } = await exitOne();
    env.as('other');
    expect((await cancel(movementId)).statusCode).toBe(403);
    env.as('user');
    env.t.clock.advance(24 * 3_600_000 + 1);
    expect((await cancel(movementId)).statusCode).toBe(403);
    env.as('admin');
    expect((await cancel(movementId)).statusCode).toBe(201);
  });

  it('annuler une entrée déjà consommée : 409 stock insuffisant', async () => {
    const res = await env.post(ENTRIES, {
      operationId: opId(),
      lines: [{ productId: env.ids.hygiene, locationId: env.ids.soin, quantity: 2, unit: 'stock' }],
    });
    await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
    });
    const r = await cancel(movements(res)[0]!.id);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: 'STOCK_INSUFFICIENT', details: { available: 1 } });
  });
});

describe('historique et consultation', () => {
  it('filtre par produit, type, utilisateur et période (jours locaux)', async () => {
    await receive(env, { productId: env.ids.hygiene, locationId: env.ids.soin, quantity: 5 });
    env.t.clock.set('2026-11-28T23:30:00.000Z'); // 29/11 00:30 à Paris
    env.as('other');
    await env.post(EXITS, {
      operationId: opId(),
      productId: env.ids.hygiene,
      locationId: env.ids.soin,
      quantity: 1,
      reason: 'SOIN',
    });
    let res = await env.httpGet(`/api/v1/movements?productId=${env.ids.hygiene}`);
    expect(res.json().total).toBe(2);
    expect(res.json().items[0].type).toBe('SORTIE'); // plus récent d'abord
    res = await env.httpGet('/api/v1/movements?type=ENTREE');
    expect(res.json().items).toHaveLength(1);
    res = await env.httpGet(`/api/v1/movements?userId=${env.ids.other}`);
    expect(res.json().total).toBe(1);
    res = await env.httpGet('/api/v1/movements?from=2026-11-29&to=2026-11-29');
    expect((res.json().items as Mv[]).map((m) => m.type)).toEqual(['SORTIE']);
    res = await env.httpGet('/api/v1/movements?to=2026-11-28');
    expect((res.json().items as Mv[]).map((m) => m.type)).toEqual(['ENTREE']);
    res = await env.httpGet(`/api/v1/movements?locationId=${env.ids.soin}&page=2&pageSize=1`);
    expect(res.json()).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    res = await env.httpGet("/api/v1/movements?sort=name'--");
    expect(res.statusCode).toBe(400);
    res = await env.httpGet('/api/v1/movements?productId=1%20OR%201=1');
    expect(res.statusCode).toBe(400);
  });

  it('GET /stock : lignes > 0, états, périmés exclus par défaut', async () => {
    await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 3,
      lotNumber: 'P',
      expiryDate: '2026-11-20',
    });
    await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 2,
      lotNumber: 'S',
      expiryDate: '2026-12-10',
    });
    await receive(env, { productId: env.ids.hygiene, locationId: env.ids.soin, quantity: 4 });
    let res = await env.httpGet('/api/v1/stock');
    expect(res.statusCode).toBe(200);
    const items = res.json().items as {
      lot: { lotNumber: string };
      state: string;
      daysToExpiry: number | null;
      product: { id: number };
    }[];
    expect(items.map((i) => [i.lot.lotNumber, i.state, i.daysToExpiry])).toEqual([
      ['', 'OK', null],
      ['S', 'PEREMPTION_PROCHE', 13],
    ]);
    res = await env.httpGet(
      `/api/v1/stock?includeExpired=true&productId=${env.ids.med}&sort=-expiry`,
    );
    expect((res.json().items as { state: string }[]).map((i) => i.state)).toEqual([
      'PEREMPTION_PROCHE',
      'PERIME',
    ]);
    res = await env.httpGet(`/api/v1/stock?locationId=${env.ids.soin}`);
    expect(res.json().total).toBe(1);
  });

  it('liste à commander : sous seuil, arrondi au conditionnement, échantillons exclus, trousses', async () => {
    await receive(env, {
      productId: env.ids.med,
      locationId: env.ids.reserve,
      quantity: 3,
      lotNumber: 'A',
      expiryDate: '2027-12-31',
    });
    await receive(env, { productId: env.ids.hygiene, locationId: env.ids.reserve, quantity: 50 });
    env.tx((tx) => {
      tx.run('INSERT INTO kit_items (location_id, product_id, target_qty) VALUES (?, ?, 2)', [
        env.ids.kit,
        env.ids.hygiene,
      ]);
      tx.run('UPDATE products SET sample = 1, low_threshold = 10 WHERE id = ?', [env.ids.vaccine]);
    });
    const res = await env.httpGet('/api/v1/orders/suggestions');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      groups: [
        {
          supplier: 'Grossiste A',
          lines: [
            expect.objectContaining({
              productId: env.ids.med,
              totalQty: 3,
              suggestedQty: 30,
              reasons: ['STOCK_BAS'],
            }),
          ],
        },
        {
          supplier: null,
          lines: [
            expect.objectContaining({
              productId: env.ids.hygiene,
              suggestedQty: 2,
              reasons: ['TROUSSE_INCOMPLETE'],
            }),
          ],
        },
      ],
    });
  });
});
