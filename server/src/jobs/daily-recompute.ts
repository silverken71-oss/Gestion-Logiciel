import { readSetting } from '../modules/alerts/snapshot.js';
import type { AppDeps } from '../app.js';
import type { JobDef } from './scheduler.js';

/** Recalcul complet des alertes à l'heure `recomputeTime` (défaut 00:05 locale). */
export function dailyRecomputeJob(deps: Pick<AppDeps, 'withTx' | 'alerts'>): JobDef {
  return {
    name: 'daily-recompute',
    schedule: { kind: 'daily', time: (tx) => readSetting(tx, 'recomputeTime') },
    run() {
      deps.withTx((tx) => deps.alerts.recomputeAll(tx));
      return 'OK';
    },
  };
}
