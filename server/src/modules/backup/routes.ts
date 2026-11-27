/** Routes sauvegarde / restauration (§4.2, admin uniquement, jamais sur le canal distant). */
import type { FastifyInstance } from 'fastify';
import { routes } from '@gestion-stock/shared';
import type { AppDeps } from '../../app.js';
import { registerRoute } from '../../http/register-route.js';
import { backupServiceFor } from './service.js';

export function registerBackupRoutes(app: FastifyInstance, deps: AppDeps): void {
  // Service résolu à l'appel : les tests peuvent le configurer avant la première requête.
  const svc = () => backupServiceFor(deps);

  registerRoute(app, routes.getBackupSettings, () => svc().getSettings());

  registerRoute(app, routes.putBackupSettings, ({ actor, ip, body }) =>
    svc().putSettings(actor, ip, body),
  );

  registerRoute(app, routes.listBackups, () => svc().list());

  registerRoute(app, routes.createBackup, ({ actor, ip }) => ({
    name: svc().create({ actor, ip, reason: 'manual' }).name,
  }));

  registerRoute(app, routes.downloadBackup, ({ actor, ip, params }) => ({
    contentType: 'application/octet-stream',
    filename: params.name,
    data: svc().download(params.name, actor, ip),
  }));

  registerRoute(app, routes.uploadRestore, ({ actor, ip, body }) => svc().stage(body, actor, ip));

  registerRoute(app, routes.applyRestore, async ({ actor, ip, params, body }) => {
    await svc().applyRestore(params.stagingId, body.recoveryCode, actor, ip);
    return { ok: true as const };
  });

  registerRoute(app, routes.rotateRecoveryCode, async ({ actor, ip, body }) => {
    const { recoveryCode } = await svc().rotateRecoveryCode(actor, ip, body.currentPassword);
    return { recoveryCode };
  });
}
