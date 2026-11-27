import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import { insertProduct, insertUser } from '../helpers/fixtures.js';
import { createScheduler, type JobDef } from '../../src/jobs/scheduler.js';
import { alertJobs, startAlertJobs } from '../../src/jobs/index.js';

interface RunRow {
  job: string;
  run_key: string;
  status: string;
  attempts: number;
  error: string | null;
}

describe('planificateur', () => {
  let t: TestApp;
  beforeEach(async () => {
    // 2026-11-27 06:00 UTC = 07:00 à Paris.
    t = await createTestApp();
    t.clock.set('2026-11-27T06:00:00.000Z');
  });
  afterEach(async () => {
    await t.close();
  });

  const runs = () => t.deps.read.all<RunRow>('SELECT * FROM job_runs ORDER BY job, run_key');

  function job(name: JobDef['name'], time: string, impl: () => 'OK' | 'IGNORE'): JobDef {
    return { name, schedule: { kind: 'daily', time: () => time }, run: impl };
  }

  it('job quotidien : pas avant l’heure locale, une seule fois par jour, rattrapage', async () => {
    let count = 0;
    const s = createScheduler({
      withTx: t.deps.withTx,
      clock: t.clock,
      jobs: [job('daily-recompute', '07:30', () => (count++, 'OK'))],
    });
    await s.tick(); // 07:00
    expect(count).toBe(0);
    t.clock.advance(3 * 3_600_000); // 10:00 : rattrapage (PC allumé après l'heure)
    await s.tick();
    await s.tick();
    expect(count).toBe(1);
    expect(runs()).toMatchObject([{ job: 'daily-recompute', run_key: '2026-11-27', status: 'OK' }]);
    t.clock.advance(24 * 3_600_000);
    await s.tick();
    expect(count).toBe(2);
  });

  it('job_runs garantit l’unicité même entre deux planificateurs (redémarrage)', async () => {
    let count = 0;
    const make = () =>
      createScheduler({
        withTx: t.deps.withTx,
        clock: t.clock,
        jobs: [job('daily-recompute', '00:05', () => (count++, 'OK'))],
      });
    await make().tick();
    await make().tick();
    expect(count).toBe(1);
  });

  it('échec : ECHEC consigné (message nettoyé), réessai après 15 min, 3 tentatives au plus', async () => {
    let count = 0;
    const errors: string[] = [];
    const s = createScheduler({
      withTx: t.deps.withTx,
      clock: t.clock,
      jobs: [
        job('email-digest', '07:00', () => {
          count++;
          throw new Error('panne\r\nligne');
        }),
      ],
      onError: (name) => errors.push(name),
    });
    await s.tick();
    expect(runs()[0]).toMatchObject({ status: 'ECHEC', attempts: 1, error: 'panne ligne' });
    await s.tick();
    expect(count).toBe(1);
    for (let i = 0; i < 4; i++) {
      t.clock.advance(15 * 60_000);
      await s.tick();
    }
    expect(count).toBe(3);
    expect(runs()[0]!.attempts).toBe(3);
    expect(errors).toHaveLength(3);
  });

  it('jobs WP4 : recalcul au démarrage, récap ignoré si e-mail désactivé, aucun paquet SMTP', async () => {
    t.deps.withTx((tx) => {
      const u = insertUser(tx, { role: 'admin' });
      insertProduct(tx, { createdBy: u, lowThreshold: 1 });
    });
    t.clock.set('2026-11-27T07:00:00.000Z'); // 08:00 Paris : recalcul et récap dus
    const s = startAlertJobs(t.deps);
    try {
      await s.tick();
      expect(
        t.deps.read.get<{ n: number }>("SELECT COUNT(*) AS n FROM alerts WHERE status = 'ACTIVE'")
          ?.n,
      ).toBe(1);
      expect(runs().map((r) => [r.job, r.status])).toEqual([
        ['daily-recompute', 'OK'],
        ['email-digest', 'IGNORE'],
      ]);
      expect(t.deps.read.all('SELECT * FROM email_outbox')).toEqual([]);
      expect(t.smtp.calls).toBe(0);
    } finally {
      s.stop();
    }
  });

  it('liste des jobs WP4', () => {
    expect(alertJobs(t.deps).map((j) => j.name)).toEqual([
      'daily-recompute',
      'email-digest',
      'email-outbox',
    ]);
  });
});
