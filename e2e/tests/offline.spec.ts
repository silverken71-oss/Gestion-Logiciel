import { rmSync } from 'node:fs';
import { expect, test, type ConsoleMessage } from '@playwright/test';
import { startServer, stopServer } from './support/server.js';

/**
 * Mode hors ligne de bout en bout (CSP Trusted Types incluse) : installation, connexion, service
 * worker actif, puis arrêt du serveur et rechargement. RT2-01 : la consultation hors ligne exige
 * le mot de passe (vérifié localement par déchiffrement) et IndexedDB ne contient rien en clair.
 * Prérequis : `npm run build` (web/dist).
 * Le serveur est lancé par le test (HTTP sur la boucle locale, autorisé par WP10 = contexte sécurisé ; HTTPS sur un port libre), données temporaires.
 */
const PASSWORD = 'Un-mot-de-passe-solide-2026!';
const PRODUCT = 'Morphine-E2E-confidentiel';

test('installation, service worker actif puis consultation hors ligne', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Trusted Types / service worker : Chromium');
  test.setTimeout(120_000);
  const server = await startServer();
  const context = await browser.newContext();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  try {
    await page.goto(server.url);
    await expect(page.getByRole('heading', { name: 'Installation du logiciel' })).toBeVisible();

    // Le jeton n'est demandé que hors boucle locale.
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

    // Un produit (nom repérable) via l'API, puis déconnexion : la clé du cache hors ligne n'est
    // dérivée qu'à une connexion avec saisie du mot de passe.
    await page.evaluate(async (name) => {
      const me = (await (await fetch('/api/v1/auth/me')).json()) as { csrfToken: string };
      const headers = { 'content-type': 'application/json', 'x-csrf-token': me.csrfToken };
      let cats = (await (await fetch('/api/v1/categories')).json()) as Array<{ id: number }>;
      if (cats.length === 0) {
        await fetch('/api/v1/categories', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Soins',
            defaultTracksLot: false,
            defaultExpiryRequired: false,
          }),
        });
        cats = (await (await fetch('/api/v1/categories')).json()) as Array<{ id: number }>;
      }
      const res = await fetch('/api/v1/products', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name, categoryId: cats[0]!.id }),
      });
      if (res.status !== 201) throw new Error(`Création du produit : ${res.status}`);
    }, PRODUCT);
    await page.getByRole('button', { name: 'Se déconnecter' }).first().click();
    await page.getByLabel(/^Identifiant/).fill('dr.martin');
    await page.getByLabel(/^Mot de passe/).fill(PASSWORD);
    await page.getByRole('button', { name: /Se connecter/ }).click();
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();

    // Instantané enregistré (chiffré) après la connexion.
    const vaultText = (): Promise<string> =>
      page.evaluate(
        () =>
          new Promise<string>((resolve, reject) => {
            const req = indexedDB.open('gs-offline');
            req.onerror = () => reject(new Error('IndexedDB'));
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('vault')) return resolve('');
              const all = db.transaction('vault').objectStore('vault').getAll();
              all.onsuccess = () =>
                resolve(
                  JSON.stringify(all.result, (_k, v: unknown) =>
                    v instanceof Uint8Array || v instanceof ArrayBuffer
                      ? new TextDecoder('latin1').decode(v)
                      : v,
                  ),
                );
            };
          }),
      );
    await expect.poll(vaultText, { timeout: 15_000 }).toContain('"ciphertext"');

    // Service worker installé, puis page rechargée sous son contrôle.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();
    expect(problems.filter((p) => /Trusted|Content Security Policy|CSP/i.test(p))).toEqual([]);

    // Aucune donnée de stock en clair dans IndexedDB (ni nom de produit, ni emplacement).
    const stored = await vaultText();
    expect(stored).toContain('"username":"dr.martin"');
    expect(stored).not.toContain(PRODUCT);
    expect(stored).not.toContain('Cabinet du test');
    expect(stored).not.toContain('Dr Martin');
    expect(stored).not.toContain(PASSWORD);
    // La v1 (stores en clair) n'existe plus.
    expect(
      await page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const req = indexedDB.open('gs-offline');
            req.onsuccess = () => resolve(Array.from(req.result.objectStoreNames));
          }),
      ),
    ).toEqual(['vault']);

    // Serveur coupé : écran de déverrouillage, aucune donnée sans mot de passe.
    await stopServer(server);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Déverrouiller la consultation hors ligne' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(/^Identifiant/)).toHaveValue('dr.martin');
    await expect(page.getByText(PRODUCT)).toHaveCount(0);

    // Mauvais mot de passe : refusé.
    await page.getByLabel(/^Mot de passe/).fill('mauvais-mot-de-passe');
    await page.getByRole('button', { name: /^Déverrouiller/ }).click();
    await expect(page.getByText('Identifiant ou mot de passe incorrect.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toHaveCount(0);

    // Bon mot de passe : bandeau et données en lecture seule.
    await page.getByLabel(/^Mot de passe/).fill(PASSWORD);
    await page.getByRole('button', { name: /^Déverrouiller/ }).click();
    await expect(page.getByText(/Hors ligne — données du/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();
    await page.getByRole('link', { name: 'Produits' }).first().click();
    await expect(page.getByText(PRODUCT)).toBeVisible();
    expect(problems.filter((p) => /Trusted|Content Security Policy|CSP/i.test(p))).toEqual([]);
  } finally {
    await context.close();
    await stopServer(server);
    rmSync(server.dataDir, { recursive: true, force: true });
  }
});
