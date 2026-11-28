import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { startServer, stopServer } from './support/server.js';

/**
 * Écran « Paramètres » (admin) de bout en bout : il s'affiche avec les réglages du serveur
 * (GET /api/v1/settings) et enregistre une modification (PATCH), relue après rechargement.
 * Régression : la route n'avait pas de handler (404 → « Élément introuvable »).
 * Prérequis : `npm run build` (web/dist).
 */
const PASSWORD = 'Un-mot-de-passe-solide-2026!';

test('l’écran Paramètres s’affiche et enregistre une modification', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Parcours couvert sur Chromium');
  test.setTimeout(120_000);
  const server = await startServer();
  const context = await browser.newContext();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  try {
    await page.goto(server.url);
    await expect(page.getByRole('heading', { name: 'Installation du logiciel' })).toBeVisible();
    const tokenField = page.getByLabel('Jeton d’installation');
    if (await tokenField.isVisible()) await tokenField.fill(server.token);
    await page.getByLabel('Votre nom').fill('Dr Martin');
    await page.getByLabel('Identifiant de connexion').fill('dr.martin');
    await page.locator('#setup-password').fill(PASSWORD);
    await page.locator('#setup-passwordConfirm').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByLabel('Nom du cabinet').fill('Cabinet du test');
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('button', { name: 'Terminer l’installation' }).click();
    await page.getByLabel(/J’ai imprimé ou noté le code/).check();
    await page.getByRole('button', { name: 'Accéder au logiciel' }).click();
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();

    const settingsResponse = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/settings') && r.request().method() === 'GET',
    );
    await page.goto(`${server.url}/admin/parametres`);
    expect((await settingsResponse).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Paramètres', level: 1 })).toBeVisible();
    await expect(page.getByText('Élément introuvable')).toHaveCount(0);
    await expect(page.getByLabel('Nom du cabinet')).toHaveValue('Cabinet du test');
    await expect(page.getByLabel('Paliers d’alerte de péremption (jours)')).toHaveValue(
      '90, 30, 7',
    );

    await page.getByLabel('Nom du cabinet').fill('Cabinet des Lilas');
    await page.getByLabel('Paliers d’alerte de péremption (jours)').fill('60, 15');
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/settings') && r.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: 'Enregistrer les paramètres' }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText('Paramètres enregistrés')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Nom du cabinet')).toHaveValue('Cabinet des Lilas');
    await expect(page.getByLabel('Paliers d’alerte de péremption (jours)')).toHaveValue('60, 15');
  } finally {
    await context.close();
    await stopServer(server);
    rmSync(server.dataDir, { recursive: true, force: true });
  }
});
