/**
 * Sauvegarde automatique quotidienne (§5.12, défaut 02:30 heure du cabinet).
 * Idempotente et rattrapable : appelée à chaque tick du planificateur, elle s'exécute au plus une
 * fois par jour local dès que l'heure est passée (PC éteint à 02:30 → sauvegarde au démarrage),
 * avec au plus 3 tentatives en cas d'échec. État dans `job_runs` (`auto-backup`, `YYYY-MM-DD`).
 */
import type { AppDeps } from '../app.js';
import { AppError } from '../errors.js';
import { loadBackupKeys, readSetting } from '../modules/backup/keys.js';
import { backupServiceFor } from '../modules/backup/service.js';
import { localParts } from '../modules/system/local-time.js';

export const AUTO_BACKUP_JOB = 'auto-backup' as const;
export const AUTO_BACKUP_MAX_ATTEMPTS = 3;

export interface AutoBackupResult {
  status: 'OK' | 'IGNORE' | 'ECHEC' | 'NOT_DUE';
  name?: string;
}

function setting(deps: AppDeps, key: string, fallback: string): string {
  const v = readSetting(deps.read, key);
  return typeof v === 'string' && v !== '' ? v : fallback;
}

export function runAutoBackup(deps: AppDeps, at: Date = deps.clock.now()): AutoBackupResult {
  const { date, time } = localParts(at, setting(deps, 'timezone', 'Europe/Paris'));
  if (time < setting(deps, 'backup.dailyTime', '02:30')) return { status: 'NOT_DUE' };

  const previous = deps.read.get<{ status: string; attempts: number }>(
    'SELECT status, attempts FROM job_runs WHERE job = ? AND run_key = ?',
    [AUTO_BACKUP_JOB, date],
  );
  if (previous && previous.status !== 'ECHEC' && previous.status !== 'RUNNING') {
    return { status: 'NOT_DUE' };
  }
  if (previous && previous.attempts >= AUTO_BACKUP_MAX_ATTEMPTS) return { status: 'NOT_DUE' };

  const startedAt = at.toISOString();
  deps.withTx((tx) =>
    tx.run(
      `INSERT INTO job_runs (job, run_key, status, attempts, started_at) VALUES (?, ?, 'RUNNING', 1, ?)
       ON CONFLICT (job, run_key) DO UPDATE SET status = 'RUNNING', attempts = attempts + 1,
         started_at = excluded.started_at, finished_at = NULL, error = NULL`,
      [AUTO_BACKUP_JOB, date, startedAt],
    ),
  );
  const finish = (status: 'OK' | 'IGNORE' | 'ECHEC', error: string | null): void => {
    deps.withTx((tx) =>
      tx.run(
        'UPDATE job_runs SET status = ?, finished_at = ?, error = ? WHERE job = ? AND run_key = ?',
        [status, deps.clock.now().toISOString(), error, AUTO_BACKUP_JOB, date],
      ),
    );
  };

  if (!loadBackupKeys(deps.read, deps.keystore)) {
    finish('IGNORE', 'Installation non terminée : aucune clé de sauvegarde');
    return { status: 'IGNORE' };
  }
  try {
    const { name } = backupServiceFor(deps).create({ actor: null, suffix: 'auto', reason: 'auto' });
    finish('OK', null);
    return { status: 'OK', name };
  } catch (err) {
    // Message nettoyé : code d'erreur uniquement, jamais de chemin ni de secret.
    const code =
      err instanceof AppError ? err.code : ((err as NodeJS.ErrnoException).code ?? 'ERREUR');
    finish('ECHEC', `Échec de la sauvegarde automatique (${code})`.slice(0, 500));
    return { status: 'ECHEC' };
  }
}

/** Descripteur pour le planificateur (`jobs/scheduler.ts`). */
export const autoBackupJob = {
  name: AUTO_BACKUP_JOB,
  run: (deps: AppDeps): AutoBackupResult => runAutoBackup(deps),
};
