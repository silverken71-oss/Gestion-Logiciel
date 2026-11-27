import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareRecoveryMaterial, storeRecoveryMaterial } from '../../src/modules/backup/keys.js';
import { backupServiceFor } from '../../src/modules/backup/service.js';
import { insertUser } from '../helpers/fixtures.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

const API = '/api/v1';
const open: TestApp[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function setup(): Promise<{ t: TestApp; adminId: number; userId: number }> {
  const t = await createTestApp();
  open.push(t);
  backupServiceFor(t.deps, { recoveryCostLog2: 10 });
  const ids = t.deps.withTx((tx) => ({
    adminId: insertUser(tx, { role: 'admin', displayName: 'Dr Admin' }),
    userId: insertUser(tx, { role: 'user', displayName: 'Marie' }),
  }));
  t.asUser({ userId: ids.adminId, role: 'admin' });
  return { t, ...ids };
}

function record(
  t: TestApp,
  userId: number | null,
  action: 'PRODUCT_UPDATED' | 'AUTH_LOGIN_OK',
): void {
  t.deps.withTx((tx) =>
    t.deps.audit.record(tx, userId ? { userId, role: 'user', sessionId: 's' } : null, {
      action,
      entityType: action === 'PRODUCT_UPDATED' ? 'product' : 'user',
      entityId: 1,
      data: { before: { name: 'a' }, after: { name: 'b' } },
    }),
  );
}

function tamper(t: TestApp, sql: string): void {
  const raw = new DatabaseSync(t.testDb.path);
  raw.exec('DROP TRIGGER IF EXISTS audit_no_update; DROP TRIGGER IF EXISTS audit_no_delete;');
  raw.exec(sql);
  raw.close();
}

describe('GET /audit', () => {
  it('liste paginée, la plus récente d’abord, avec nom affiché', async () => {
    const { t, userId } = await setup();
    for (let i = 0; i < 5; i++) {
      record(t, userId, 'PRODUCT_UPDATED');
      t.clock.advance(1000);
    }
    const res = await t.app.inject({ method: 'GET', url: `${API}/audit?page=2&pageSize=2` });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ items: { id: number; hmac: string }[] }>();
    expect(body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(body.items.map((e) => e.id)).toEqual([3, 2]);
    expect(body.items[0]).toMatchObject({
      userId,
      userDisplayName: 'Marie',
      action: 'PRODUCT_UPDATED',
      data: { before: { name: 'a' }, after: { name: 'b' } },
    });
    expect(body.items[0]!.hmac).toMatch(/^[0-9a-f]{64}$/);
  });

  it('filtre par utilisateur, action, type d’entité et jours locaux', async () => {
    const { t, userId, adminId } = await setup();
    t.clock.set('2026-11-26T23:30:00.000Z'); // 27/11 à 00 h 30 à Paris (26/11 en UTC)
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2026-11-27T23:30:00.000Z'); // 28/11 à 00 h 30 à Paris
    record(t, adminId, 'AUTH_LOGIN_OK');
    const q = async (qs: string): Promise<number[]> =>
      (await t.app.inject({ method: 'GET', url: `${API}/audit?${qs}` }))
        .json<{ items: { id: number }[] }>()
        .items.map((e) => e.id);
    expect(await q(`userId=${userId}`)).toEqual([1]);
    expect(await q('action=AUTH_LOGIN_OK')).toEqual([2]);
    expect(await q('entityType=product')).toEqual([1]);
    expect(await q('from=2026-11-27&to=2026-11-27')).toEqual([1]);
    expect(await q('from=2026-11-28')).toEqual([2]);
  });

  it('refuse les filtres invalides et les injections', async () => {
    const { t } = await setup();
    for (const qs of [
      'action=DROP_TABLE',
      "entityType=x'%20OR%201=1--&unknown=1",
      'from=2026-02-30',
      'pageSize=1000',
    ]) {
      expect(
        (await t.app.inject({ method: 'GET', url: `${API}/audit?${qs}` })).statusCode,
        qs,
      ).toBe(400);
    }
  });
});

describe('GET /audit/verify', () => {
  it('chaîne intègre : ok, consigné en AUDIT_VERIFIED', async () => {
    const { t, userId } = await setup();
    record(t, userId, 'PRODUCT_UPDATED');
    const res = await t.app.inject({ method: 'GET', url: `${API}/audit/verify` });
    expect(res.json()).toMatchObject({ ok: true, checked: 1 });
    const last = t.deps.read.get<{ action: string; data_json: string }>(
      'SELECT action, data_json FROM audit_log ORDER BY id DESC LIMIT 1',
    )!;
    expect(last.action).toBe('AUDIT_VERIFIED');
  });

  it('altération hors application détectée avec la première entrée rompue', async () => {
    const { t, userId } = await setup();
    record(t, userId, 'PRODUCT_UPDATED');
    record(t, userId, 'PRODUCT_UPDATED');
    tamper(t, `UPDATE audit_log SET data_json = '{"after":{"name":"x"}}' WHERE id = 2`);
    const res = await t.app.inject({ method: 'GET', url: `${API}/audit/verify` });
    expect(res.json()).toMatchObject({ ok: false, firstBrokenId: 2 });
  });
});

describe('POST /audit/purge', () => {
  it('supprime seulement le préfixe de plus de 3 ans et pose une ancre vérifiable', async () => {
    const { t, userId } = await setup();
    t.clock.set('2022-06-01T10:00:00.000Z');
    record(t, userId, 'PRODUCT_UPDATED');
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2024-01-01T10:00:00.000Z');
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2026-11-27T08:00:00.000Z');

    const res = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ purged: 2, upToId: 2 });
    const ids = t.deps.read.all<{ id: number; action: string }>(
      'SELECT id, action FROM audit_log ORDER BY id',
    );
    expect(ids).toEqual([
      { id: 3, action: 'PRODUCT_UPDATED' },
      { id: 4, action: 'AUDIT_PURGED' },
    ]);
    expect(t.deps.audit.verify(t.deps.db)).toMatchObject({ ok: true, checked: 2 });
    expect(t.deps.read.get('SELECT count(*) AS n FROM _audit_purge')).toEqual({ n: 0 });

    // Rien d'autre à purger ; les triggers protègent toujours le journal.
    const again = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: true },
    });
    expect(again.json()).toEqual({ purged: 0, upToId: null });
    expect(() => t.deps.withTx((tx) => tx.run('DELETE FROM audit_log WHERE id = 3'))).toThrow();
  });

  it('archive par une sauvegarde chiffrée avant de purger si les clés existent', async () => {
    const { t, userId, adminId } = await setup();
    const m = await prepareRecoveryMaterial({ costLog2: 10 });
    t.deps.withTx((tx) => storeRecoveryMaterial(tx, t.deps.keystore, m, t.clock.now(), adminId));
    t.clock.set('2020-01-01T00:00:00.000Z');
    record(t, userId, 'PRODUCT_UPDATED');
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2026-11-27T08:00:00.000Z');
    await t.app.inject({ method: 'POST', url: `${API}/audit/purge`, payload: { confirm: true } });
    expect(
      backupServiceFor(t.deps)
        .list()
        .map((f) => f.name),
    ).toEqual(['gs-20261127-080000-purge.gsbak']);
  });

  it('ne purge jamais la dernière entrée, même ancienne', async () => {
    const { t, userId } = await setup();
    t.clock.set('2020-01-01T00:00:00.000Z');
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2026-11-27T08:00:00.000Z');
    const res = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: true },
    });
    expect(res.json()).toEqual({ purged: 0, upToId: null });
  });

  it('refusée si la chaîne est rompue, sans confirmation ou pour un non-admin', async () => {
    const { t, userId, adminId } = await setup();
    t.clock.set('2020-01-01T00:00:00.000Z');
    record(t, userId, 'PRODUCT_UPDATED');
    record(t, userId, 'PRODUCT_UPDATED');
    t.clock.set('2026-11-27T08:00:00.000Z');
    const noConfirm = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: false },
    });
    expect(noConfirm.statusCode).toBe(400);

    t.asUser({ userId, role: 'user' });
    const forbidden = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: true },
    });
    expect(forbidden.statusCode).toBe(403);

    tamper(t, `UPDATE audit_log SET ip = '10.0.0.1' WHERE id = 1`);
    t.asUser({ userId: adminId, role: 'admin' });
    const broken = await t.app.inject({
      method: 'POST',
      url: `${API}/audit/purge`,
      payload: { confirm: true },
    });
    expect(broken.statusCode).toBe(409);
    expect(broken.json().error.details).toEqual({ reason: 'AUDIT_CHAIN_BROKEN' });
    expect(t.deps.read.get('SELECT count(*) AS n FROM audit_log')).toEqual({ n: 2 });
  });
});
