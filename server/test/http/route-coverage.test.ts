/**
 * Couverture du contrat (§5.5) : chaque route de `shared/contracts/routes.ts` doit avoir un
 * handler enregistré dans l'application construite par `buildApp` (modules par défaut).
 * Seules les routes de la liste blanche ci-dessous, chacune justifiée, en sont exemptées.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ROUTE_LIST, type RouteName } from '@gestion-stock/shared';
import { CONTRACT_EXEMPTIONS } from '../../src/http/register-route.js';
import { modules as defaultModules } from '../../src/modules/index.js';
import { registerSettingsRoutes } from '../../src/modules/settings/routes.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

/**
 * Liste blanche : routes du contrat volontairement sans handler Fastify déclaré.
 * - `caCertificate` : fichier public de la CA servi par le site statique TLS (`main.ts`,
 *   `tls.caSite()`) et par l'écoute HTTP 8080 (`plain-http.ts`), sans session ni donnée.
 * Les routes de l'accès distant / 2FA (§10, reportées à WP13) ne sont pas encore déclarées dans
 * `routes.ts` : à leur ajout, elles devront être implémentées ou ajoutées ici avec justification.
 */
const WHITELIST: readonly RouteName[] = ['caCertificate'];

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('contrat des routes : aucune route sans handler', () => {
  it('chaque route de routes.ts est enregistrée par les modules par défaut', async () => {
    t = await createTestApp();
    const app = t.app;
    const missing = ROUTE_LIST.filter(
      (r) => !WHITELIST.includes(r.name) && !app.hasRoute({ method: r.method, url: r.path }),
    ).map((r) => `${r.name} (${r.method} ${r.path})`);
    expect(missing).toEqual([]);
  });

  it('la liste blanche du test et celle du serveur sont identiques et justifiées', () => {
    expect(Object.keys(CONTRACT_EXEMPTIONS).sort()).toEqual([...WHITELIST].sort());
    for (const reason of Object.values(CONTRACT_EXEMPTIONS))
      expect(reason?.length).toBeGreaterThan(20);
  });

  it('les routes exemptées existent bien dans le contrat', () => {
    const names = new Set(ROUTE_LIST.map((r) => r.name));
    for (const name of WHITELIST) expect(names.has(name)).toBe(true);
  });

  it('le démarrage échoue si une route du contrat n’a pas de handler', async () => {
    const partial = defaultModules.filter((m) => m !== registerSettingsRoutes);
    await expect(createTestApp({ modules: partial, checkContract: true })).rejects.toThrow(
      /Routes du contrat sans handler.*getSettings \(GET \/api\/v1\/settings\)/,
    );
  });

  it('les modules par défaut démarrent avec la vérification active', async () => {
    t = await createTestApp();
    expect(t.app.hasRoute({ method: 'PATCH', url: '/api/v1/settings' })).toBe(true);
  });
});
