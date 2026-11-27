/**
 * RT-03 : « aucune route GET ne modifie l'état » (§5.4), à une exception près, déclarée dans le
 * contrat : la « lecture tracée » (`tracedRead`), dont la seule écriture est une entrée d'audit.
 * - toute route GET qui écrit en base doit être déclarée `tracedRead` ;
 * - les autres routes GET (sans paramètre de chemin) ne déclenchent aucun commit.
 * La détection repose sur `PRAGMA data_version` lu par une connexion indépendante : il change dès
 * qu'une autre connexion valide une écriture.
 */
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROUTE_LIST, routes, type AnyRouteDef } from '@gestion-stock/shared';
import { prepareRecoveryMaterial, storeRecoveryMaterial } from '../../src/modules/backup/keys.js';
import { backupServiceFor } from '../../src/modules/backup/service.js';
import { insertUser } from '../helpers/fixtures.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

let t: TestApp;
let probe: DatabaseSync;

beforeEach(async () => {
  t = await createTestApp();
  backupServiceFor(t.deps, { recoveryCostLog2: 10 });
  const adminId = t.deps.withTx((tx) => insertUser(tx, { role: 'admin', username: 'admin' }));
  const m = await prepareRecoveryMaterial({ costLog2: 10 });
  t.deps.withTx((tx) => storeRecoveryMaterial(tx, t.deps.keystore, m, t.clock.now(), adminId));
  t.asUser({ userId: adminId, role: 'admin' });
  probe = new DatabaseSync(t.testDb.path, { readOnly: true });
});

afterEach(async () => {
  probe.close();
  await t.close();
});

function dataVersion(): number {
  return Number(
    (probe.prepare('PRAGMA data_version').get() as { data_version: number }).data_version,
  );
}

function auditCount(): number {
  return t.deps.read.get<{ n: number }>('SELECT count(*) AS n FROM audit_log')!.n;
}

async function observe(url: string) {
  const version = dataVersion();
  const audits = auditCount();
  const res = await t.app.inject({ method: 'GET', url });
  return { res, wrote: dataVersion() !== version, auditDelta: auditCount() - audits };
}

describe('RT-03 : routes GET et « lecture tracée »', () => {
  it('« lecture tracée » réservée aux GET', () => {
    for (const def of ROUTE_LIST as readonly AnyRouteDef[]) {
      if (def.tracedRead) expect(def.method, def.path).toBe('GET');
    }
  });

  it('l’export est une lecture tracée : seule une entrée d’audit est écrite', async () => {
    expect(routes.exportReport.tracedRead).toBe(true);
    const { res, wrote, auditDelta } = await observe('/api/v1/exports/stock?format=csv');
    expect(res.statusCode, res.body).toBe(200);
    expect(wrote).toBe(true);
    expect(auditDelta).toBe(1);
    expect(
      t.deps.read.get<{ action: string }>('SELECT action FROM audit_log ORDER BY id DESC LIMIT 1')
        ?.action,
    ).toBe('EXPORT_DONE');
  });

  it('téléchargement de sauvegarde et vérification d’audit : lectures tracées', async () => {
    const created = await t.app.inject({ method: 'POST', url: '/api/v1/backups' });
    expect(created.statusCode).toBe(201);
    const name = created.json<{ name: string }>().name;
    for (const [def, url] of [
      [routes.downloadBackup, `/api/v1/backups/${name}`],
      [routes.verifyAudit, '/api/v1/audit/verify'],
    ] as const) {
      expect(def.tracedRead, url).toBe(true);
      const { res, wrote, auditDelta } = await observe(url);
      expect(res.statusCode, url).toBe(200);
      expect(wrote, url).toBe(true);
      expect(auditDelta, url).toBe(1);
    }
  });

  it('les autres routes GET sans paramètre de chemin n’écrivent rien', async () => {
    const candidates = (ROUTE_LIST as readonly AnyRouteDef[]).filter(
      (def) => def.method === 'GET' && !def.tracedRead && !def.path.includes(':'),
    );
    expect(candidates.length).toBeGreaterThan(10);
    for (const def of candidates) {
      const { res, wrote } = await observe(def.path);
      expect(res.statusCode, def.path).toBeLessThan(500);
      expect(wrote, `${def.path} a écrit en base sans être déclarée tracedRead`).toBe(false);
    }
  });
});
