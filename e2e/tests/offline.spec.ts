import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type ConsoleMessage } from '@playwright/test';

/**
 * Mode hors ligne de bout en bout (CSP Trusted Types incluse) : installation, connexion, service
 * worker actif, puis arrêt du serveur et rechargement. Prérequis : `npm run build` (web/dist).
 * Le serveur est lancé par le test (HTTP sur la boucle locale, autorisé par WP10 = contexte sécurisé ; HTTPS sur un port libre), données temporaires.
 */
const SERVER_DIR = fileURLToPath(new URL('../../server', import.meta.url));
const PASSWORD = 'Un-mot-de-passe-solide-2026!';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

interface RunningServer {
  child: ChildProcess;
  url: string;
  token: string;
  dataDir: string;
}

async function startServer(): Promise<RunningServer> {
  const port = await freePort();
  const httpsPort = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'gs-e2e-'));
  const child = spawn(
    process.execPath,
    ['--experimental-transform-types', '--import', './scripts/register-ts.js', 'src/main.ts'],
    {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        GS_DATA_DIR: dataDir,
        GS_PORT: String(port),
        GS_HTTPS_PORT: String(httpsPort),
      },
    },
  );
  let out = '';
  const token = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Serveur non démarré :\n${out}`)), 30_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const m = /Jeton d’installation : (\S+)/.exec(out);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.once('exit', () => reject(new Error(`Serveur arrêté :\n${out}`)));
  });
  return { child, url: `http://127.0.0.1:${port}`, token, dataDir };
}

function stopServer(s: RunningServer): Promise<void> {
  return new Promise((resolve) => {
    if (s.child.exitCode !== null) return resolve();
    s.child.once('exit', () => resolve());
    s.child.kill('SIGTERM');
    setTimeout(() => {
      s.child.kill('SIGKILL');
    }, 10_000).unref();
  });
}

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

    // Connexion si l'installation ne connecte pas d'office.
    const login = page.getByLabel('Identifiant', { exact: true });
    if (await login.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await login.fill('dr.martin');
      await page.getByLabel('Mot de passe', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: /Se connecter/ }).click();
    }
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();

    // Service worker installé, puis page rechargée sous son contrôle.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();
    // L'instantané hors ligne est stocké après la connexion.
    await page.waitForTimeout(1_500);
    expect(problems.filter((p) => /Trusted|Content Security Policy|CSP/i.test(p))).toEqual([]);

    // Serveur coupé : le bandeau et les données restent affichés.
    await stopServer(server);
    await page.reload();
    await expect(page.getByText(/Hors ligne — données du/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Bonjour Dr Martin' })).toBeVisible();
    expect(problems.filter((p) => /Trusted|Content Security Policy|CSP/i.test(p))).toEqual([]);
  } finally {
    await context.close();
    await stopServer(server);
    rmSync(server.dataDir, { recursive: true, force: true });
  }
});
