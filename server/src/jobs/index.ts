/**
 * Jobs WP4. Le point d'entrée du serveur (WP8) appelle `startAlertJobs(app.deps)` après `buildApp`
 * et `scheduler.stop()` à l'arrêt ; d'autres lots ajoutent leurs `JobDef` (auto-backup, housekeeping…).
 */
import type { AppDeps } from '../app.js';
import { dailyRecomputeJob } from './daily-recompute.js';
import { emailDigestJob } from './email-digest.js';
import { emailOutboxJob } from './email-outbox.js';
import { createScheduler, type JobDef, type Scheduler } from './scheduler.js';

export function alertJobs(deps: AppDeps): JobDef[] {
  return [dailyRecomputeJob(deps), emailDigestJob(deps), emailOutboxJob(deps)];
}

export function startAlertJobs(
  deps: AppDeps,
  extraJobs: readonly JobDef[] = [],
  onError?: (job: string, error: unknown) => void,
): Scheduler {
  const scheduler = createScheduler({
    withTx: deps.withTx,
    clock: deps.clock,
    jobs: [...alertJobs(deps), ...extraJobs],
    // Recalcul complet au démarrage (besoins §5.2).
    onStart: () => deps.withTx((tx) => void deps.alerts.recomputeAll(tx)),
    ...(onError ? { onError } : {}),
  });
  scheduler.start();
  return scheduler;
}

export { createScheduler, type JobDef, type Scheduler } from './scheduler.js';
