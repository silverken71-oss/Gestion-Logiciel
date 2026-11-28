import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS_DEFAULTS } from '@gestion-stock/shared/schemas/settings';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import {
  insertLocation,
  insertLot,
  insertMovement,
  insertProduct,
  insertUser,
} from '../helpers/fixtures.js';

const URL = '/api/v1/settings';

interface AuditRow {
  action: string;
  user_id: number | null;
  entity_type: string;
  entity_id: string;
  data_json: string;
}

describe('réglages généraux (GET/PATCH /settings, GET /settings/public)', () => {
  let t: TestApp;
  let adminId: number;

  beforeEach(async () => {
    t = await createTestApp();
    adminId = t.deps.withTx((tx) => insertUser(tx, { role: 'admin' }));
    t.asUser({ userId: adminId, role: 'admin' });
  });
  afterEach(async () => {
    await t.close();
  });

  const audits = (): AuditRow[] =>
    t.deps.read.all<AuditRow>(
      "SELECT action, user_id, entity_type, entity_id, data_json FROM audit_log WHERE action = 'SETTINGS_UPDATED' ORDER BY id",
    );
  const patch = (payload: unknown) =>
    t.app.inject({ method: 'PATCH', url: URL, payload: payload as Record<string, unknown> });

  it('GET renvoie les réglages par défaut, exactement au format GeneralSettings', async () => {
    const res = await t.app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      cabinetName: SETTINGS_DEFAULTS.cabinetName,
      timezone: SETTINGS_DEFAULTS.timezone,
      expiryTiers: [90, 30, 7],
      defaultKitPeriodDays: 30,
      sessionIdleMinutes: 30,
      recomputeTime: '00:05',
      auditRetentionYears: 3,
      soundFeedback: true,
      offlineEnabled: true,
    });
  });

  it('PATCH enregistre, trace dans l’audit (avant/après) et renvoie les réglages à jour', async () => {
    const res = await patch({ cabinetName: 'Cabinet des Lilas', offlineEnabled: false });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ cabinetName: 'Cabinet des Lilas', offlineEnabled: false });

    const again = await t.app.inject({ method: 'GET', url: URL });
    expect(again.json()).toMatchObject({ cabinetName: 'Cabinet des Lilas', offlineEnabled: false });

    const [entry, ...rest] = audits();
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      user_id: adminId,
      entity_type: 'settings',
      entity_id: 'general',
    });
    expect(JSON.parse(entry!.data_json)).toEqual({
      changes: {
        cabinetName: { before: 'Mon cabinet', after: 'Cabinet des Lilas' },
        offlineEnabled: { before: true, after: false },
      },
      alertsRecomputed: false,
    });
  });

  it('PATCH sans changement effectif : aucune écriture ni trace', async () => {
    const res = await patch({ cabinetName: 'Mon cabinet', expiryTiers: [7, 30, 90] });
    expect(res.statusCode).toBe(200);
    expect(audits()).toEqual([]);
  });

  it('paliers triés décroissants et recalcul des alertes quand ils changent', async () => {
    const reserve = t.deps.withTx((tx) => insertLocation(tx, { name: 'Réserve' }));
    t.deps.withTx((tx) => {
      const p = insertProduct(tx, { createdBy: adminId });
      const lot = insertLot(tx, { productId: p, expiryDate: '2026-12-20' });
      insertMovement(tx, { type: 'ENTREE', lotId: lot, userId: adminId, quantity: 1, to: reserve });
      t.deps.alerts.onStockChanged(tx, [p]);
    });
    const tier = (): number | null | undefined =>
      t.deps.read.get<{ tier_days: number | null }>(
        "SELECT tier_days FROM alerts WHERE type = 'PEREMPTION_PROCHE' AND status = 'ACTIVE'",
      )?.tier_days;
    expect(tier()).toBe(30);

    const res = await patch({ expiryTiers: [60, 90] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ expiryTiers: [90, 60] });
    expect(tier()).toBe(60);
    expect(JSON.parse(audits()[0]!.data_json)).toMatchObject({ alertsRecomputed: true });
  });

  it.each([
    [{}, 'corps vide'],
    [{ cabinetName: '' }, 'nom vide'],
    [{ timezone: 'Mars/Olympus' }, 'fuseau inconnu'],
    [{ expiryTiers: [30, 30] }, 'paliers en double'],
    [{ expiryTiers: [1, 2, 3, 4, 5] }, 'plus de 4 paliers'],
    [{ expiryTiers: [0] }, 'palier hors bornes'],
    [{ sessionIdleMinutes: 2 }, 'inactivité trop courte'],
    [{ recomputeTime: '25:00' }, 'heure invalide'],
    [{ auditRetentionYears: 31 }, 'rétention hors bornes'],
    [{ offlineEnabled: 'oui' }, 'booléen attendu'],
    [{ 'backup.keep': 3 }, 'clé hors liste blanche'],
    [{ cabinetName: 'X', extra: 1 }, 'clé inconnue'],
  ] as [Record<string, unknown>, string][])(
    'refuse une saisie invalide (%j : %s) sans rien écrire',
    async (payload, _label) => {
      const res = await patch(payload);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
      expect(audits()).toEqual([]);
    },
  );

  it('réservé à l’administrateur (GET et PATCH)', async () => {
    const userId = t.deps.withTx((tx) => insertUser(tx, { role: 'user' }));
    t.asUser({ userId, role: 'user' });
    expect((await t.app.inject({ method: 'GET', url: URL })).statusCode).toBe(403);
    expect((await patch({ cabinetName: 'Pirate' })).statusCode).toBe(403);
    t.asUser(null);
    expect((await t.app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    expect(audits()).toEqual([]);
  });

  it('GET /settings/public : sous-ensemble non sensible, accessible à tout utilisateur', async () => {
    await patch({ cabinetName: 'Cabinet des Lilas' });
    const userId = t.deps.withTx((tx) => insertUser(tx, { role: 'user' }));
    t.asUser({ userId, role: 'user' });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/settings/public' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      cabinetName: 'Cabinet des Lilas',
      timezone: 'Europe/Paris',
      expiryTiers: [90, 30, 7],
      defaultKitPeriodDays: 30,
      soundFeedback: true,
      offlineEnabled: true,
    });
  });
});
