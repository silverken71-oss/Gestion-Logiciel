import type { AppDeps } from '../app.js';
import type { JobDef, JobOutcome } from './scheduler.js';

/** Envoi de la file à chaque tick ; l'état (tentatives, prochain essai) vit dans `email_outbox`. */
export function emailOutboxJob(deps: Pick<AppDeps, 'email'>): JobDef {
  return {
    name: 'email-outbox',
    schedule: { kind: 'tick' },
    async run(): Promise<JobOutcome> {
      await deps.email.processOutbox();
      return 'OK';
    },
  };
}
