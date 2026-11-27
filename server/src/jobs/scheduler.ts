/**
 * Planificateur interne (§6) : `setInterval` 60 s, `tick(now)`. Un job quotidien a une heure locale
 * et une `run_key` (date locale) ; la clé primaire de `job_runs` garantit une exécution par jour,
 * avec rattrapage si l'heure est passée (PC éteint la nuit). Pas de cron système.
 */
import type { JobName } from '@gestion-stock/shared';
import { localDate, localTimeOfDay } from '@gestion-stock/shared/domain/alert-rules';
import type { Tx, WithTx } from '../db/tx.js';
import { readSetting } from '../modules/alerts/snapshot.js';
import type { Clock } from '../types.js';

export type JobOutcome = 'OK' | 'IGNORE';

export interface JobDef {
  name: JobName;
  /** `daily` : une fois par jour local à `time(tx)` ; `tick` : à chaque tick (état dans sa propre file). */
  schedule: { kind: 'daily'; time: (tx: Tx) => string } | { kind: 'tick' };
  run(now: Date): JobOutcome | Promise<JobOutcome>;
}

export interface SchedulerOptions {
  withTx: WithTx;
  clock: Clock;
  jobs: readonly JobDef[];
  intervalMs?: number;
  /** Exécuté une fois au démarrage (ex. recalcul complet des alertes). */
  onStart?: () => void;
  onError?: (job: JobName, error: unknown) => void;
}

export interface Scheduler {
  start(): void;
  stop(): void;
  tick(now?: Date): Promise<void>;
}

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 15 * 60_000;

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').slice(0, 500);
}

interface RunRow {
  status: 'RUNNING' | 'OK' | 'ECHEC' | 'IGNORE';
  attempts: number;
  started_at: string;
  finished_at: string | null;
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const { withTx, clock } = options;
  let timer: NodeJS.Timeout | null = null;
  let ticking: Promise<void> | null = null;
  const inFlight = new Set<JobName>();

  /** Réserve l'exécution du jour ; `false` si déjà faite, en cours ou épuisée. */
  function claim(job: JobName, runKey: string, now: Date): boolean {
    return withTx((tx) => {
      const row = tx.get<RunRow>(
        'SELECT status, attempts, started_at, finished_at FROM job_runs WHERE job = ? AND run_key = ?',
        [job, runKey],
      );
      const ts = now.toISOString();
      if (!row) {
        tx.run(
          `INSERT INTO job_runs (job, run_key, status, attempts, started_at) VALUES (?, ?, 'RUNNING', 1, ?)`,
          [job, runKey, ts],
        );
        return true;
      }
      if (row.status === 'OK' || row.status === 'IGNORE' || row.attempts >= MAX_ATTEMPTS) {
        return false;
      }
      const since = new Date(row.finished_at ?? row.started_at).getTime();
      if (now.getTime() - since < RETRY_DELAY_MS) return false;
      tx.run(
        `UPDATE job_runs SET status = 'RUNNING', attempts = attempts + 1, started_at = ?,
                finished_at = NULL, error = NULL WHERE job = ? AND run_key = ?`,
        [ts, job, runKey],
      );
      return true;
    });
  }

  function finish(job: JobName, runKey: string, status: 'OK' | 'IGNORE' | 'ECHEC', error?: string) {
    withTx((tx) => {
      tx.run(
        'UPDATE job_runs SET status = ?, finished_at = ?, error = ? WHERE job = ? AND run_key = ?',
        [status, clock.now().toISOString(), error ?? null, job, runKey],
      );
    });
  }

  async function runDaily(def: JobDef, runKey: string, now: Date): Promise<void> {
    if (!claim(def.name, runKey, now)) return;
    try {
      finish(def.name, runKey, await def.run(now));
    } catch (err) {
      finish(def.name, runKey, 'ECHEC', cleanError(err));
      options.onError?.(def.name, err);
    }
  }

  async function doTick(now: Date): Promise<void> {
    const { tz } = withTx((tx) => ({ tz: readSetting(tx, 'timezone') }));
    const today = localDate(now, tz);
    const hhmm = localTimeOfDay(now, tz);
    for (const def of options.jobs) {
      if (inFlight.has(def.name)) continue;
      inFlight.add(def.name);
      try {
        if (def.schedule.kind === 'tick') {
          try {
            await def.run(now);
          } catch (err) {
            options.onError?.(def.name, err);
          }
        } else {
          const time = def.schedule.time;
          const due = withTx((tx) => time(tx));
          if (hhmm >= due) await runDaily(def, today, now);
        }
      } finally {
        inFlight.delete(def.name);
      }
    }
  }

  function tick(now: Date = clock.now()): Promise<void> {
    ticking ??= doTick(now).finally(() => {
      ticking = null;
    });
    return ticking;
  }

  return {
    tick,
    start() {
      if (timer) return;
      try {
        options.onStart?.();
      } catch (err) {
        options.onError?.('daily-recompute', err);
      }
      void tick();
      timer = setInterval(() => void tick(), options.intervalMs ?? 60_000);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
