import { readSetting } from '../modules/alerts/snapshot.js';
import type { AppDeps } from '../app.js';
import type { JobDef } from './scheduler.js';

/** Met le récapitulatif quotidien en file (heure `email.sendTime`) ; IGNORE s'il n'y a rien de neuf. */
export function emailDigestJob(deps: Pick<AppDeps, 'email'>): JobDef {
  return {
    name: 'email-digest',
    schedule: { kind: 'daily', time: (tx) => readSetting(tx, 'email.sendTime') },
    run() {
      return deps.email.queueDigest() === 'QUEUED' ? 'OK' : 'IGNORE';
    },
  };
}
