// @vitest-environment jsdom
import { setViewportWidth } from './test/dom.js';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api/client.js';
import { AppProviders } from './app.js';
import { AppRoutes } from './router.js';
import { axeViolations } from './test/axe.js';
import { ADMIN, fail, fakeApi, meBody, ok, type Handler } from './test/fake-api.js';

const STATUS_OK = { 'GET /api/v1/setup/status': ok({ needsSetup: false }) };

function renderApp(client: ApiClient, route = '/') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AppProviders client={client}>
        <AppRoutes />
      </AppProviders>
    </MemoryRouter>,
  );
}

function loggedIn(extra: Record<string, Handler> = {}, me = meBody()) {
  return fakeApi({ ...STATUS_OK, 'GET /api/v1/auth/me': ok(me), ...extra });
}

describe('assistant d’installation', () => {
  it('guide les 4 étapes, envoie /setup et affiche le code de récupération une fois', async () => {
    let installed = false;
    const { client, requests } = fakeApi({
      'GET /api/v1/setup/status': () => ok({ needsSetup: !installed })(),
      'POST /api/v1/setup': () => {
        installed = true;
        return {
          status: 201,
          body: {
            user: ADMIN,
            csrfToken: 'csrf-setup',
            recoveryCode: 'ABCDE-FGHIJ-KLMNO-PQRST-UVWXY',
          },
        };
      },
      'GET /api/v1/auth/me': ok(meBody()),
    });
    const user = userEvent.setup();
    const { container } = renderApp(client, '/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Installation du logiciel' }),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/Jeton d’installation/)).toBeNull(); // poste serveur (localhost)
    expect(await axeViolations(container)).toEqual([]);

    // Étape 1 : validation locale, focus sur le premier champ en erreur.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(document.activeElement).toBe(screen.getByLabelText(/Votre nom/));
    await user.type(screen.getByLabelText(/Votre nom/), 'Dr Martin');
    await user.type(screen.getByLabelText(/Identifiant de connexion/), 'dr.martin');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'court');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText(/au moins 12 caractères \(actuellement 5\)/)).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Mot de passe/));
    await user.type(screen.getByLabelText(/^Mot de passe/), 'cheval agrafe batterie');
    await user.type(screen.getByLabelText(/Confirmer le mot de passe/), 'cheval agrafe batterie');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    // Étape 2 : cabinet et fuseau (Europe/Paris par défaut).
    expect(screen.getByRole('heading', { level: 2, name: 'Cabinet' })).toBe(document.activeElement);
    await user.type(screen.getByLabelText(/Nom du cabinet/), 'Cabinet du Parc');
    expect(screen.getByLabelText<HTMLSelectElement>(/Fuseau horaire/).value).toBe('Europe/Paris');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    // Étape 3 : récapitulatif puis envoi.
    expect(screen.getByText('Cabinet du Parc')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Terminer l’installation' }));
    const setupReq = requests.find((r) => r.key === 'POST /api/v1/setup');
    expect(setupReq?.body).toEqual({
      admin: {
        username: 'dr.martin',
        displayName: 'Dr Martin',
        password: 'cheval agrafe batterie',
      },
      cabinetName: 'Cabinet du Parc',
      timezone: 'Europe/Paris',
      createDefaultLocations: true,
    });

    // Étape 4 : code affiché ; accès au logiciel seulement après confirmation.
    expect(await screen.findByText('ABCDE-FGHIJ-KLMNO-PQRST-UVWXY')).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Accéder au logiciel' }));
    expect(screen.getByText(/Cochez la case/).getAttribute('role')).toBe('alert');
    await user.click(screen.getByLabelText(/J’ai imprimé ou noté/));
    await user.click(screen.getByRole('button', { name: 'Accéder au logiciel' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Bonjour Dr Martin' }),
    ).toBeTruthy();
    expect(screen.queryByText('ABCDE-FGHIJ-KLMNO-PQRST-UVWXY')).toBeNull();
  });

  it('revient à l’étape concernée quand le serveur refuse le mot de passe', async () => {
    const { client } = fakeApi({
      'GET /api/v1/setup/status': ok({ needsSetup: true }),
      'POST /api/v1/setup': fail(422, 'PASSWORD_POLICY'),
    });
    const user = userEvent.setup();
    renderApp(client, '/installation');
    await user.type(await screen.findByLabelText(/Votre nom/), 'Dr Martin');
    await user.type(screen.getByLabelText(/Identifiant de connexion/), 'dr.martin');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'motdepasse123456');
    await user.type(screen.getByLabelText(/Confirmer/), 'motdepasse123456');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.type(screen.getByLabelText(/Nom du cabinet/), 'Cabinet');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.click(screen.getByRole('button', { name: 'Terminer l’installation' }));
    expect(await screen.findByText(/Ce mot de passe n’est pas accepté/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Compte administrateur' })).toBeTruthy();
  });

  it('indique quand l’installation est déjà faite', async () => {
    const { client } = fakeApi({
      ...STATUS_OK,
      'GET /api/v1/auth/me': fail(401, 'UNAUTHENTICATED'),
    });
    renderApp(client, '/installation');
    expect(
      await screen.findByRole('heading', { name: 'Installation déjà effectuée' }),
    ).toBeTruthy();
  });
});

describe('connexion et accès', () => {
  it('redirige vers la connexion puis revient à la page demandée', async () => {
    let logged = false;
    const { client, requests } = fakeApi({
      ...STATUS_OK,
      'GET /api/v1/auth/me': () => (logged ? ok(meBody())() : fail(401, 'UNAUTHENTICATED')()),
      'POST /api/v1/auth/login': ({ body }) => {
        const b = body as { password: string };
        if (b.password !== 'bon mot de passe') return fail(401, 'INVALID_CREDENTIALS')();
        logged = true;
        return ok({ user: ADMIN, csrfToken: 'csrf-login', mustChangePassword: false })();
      },
    });
    const user = userEvent.setup();
    const { container } = renderApp(client, '/compte');
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(screen.getByText('Saisissez votre identifiant.')).toBeTruthy();

    await user.type(screen.getByLabelText(/Identifiant/), 'dr.martin');
    await user.type(screen.getByLabelText(/^Mot de passe/), 'mauvais');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(
      (await screen.findByText(/Identifiant ou mot de passe incorrect/)).closest('[role="alert"]'),
    ).not.toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^Mot de passe/).value).toBe('');

    await user.type(screen.getByLabelText(/^Mot de passe/), 'bon mot de passe');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Mon compte' })).toBeTruthy();

    // Le jeton CSRF de la session accompagne la déconnexion.
    await user.click(screen.getAllByRole('button', { name: /Se déconnecter/ })[0]!);
    const logout = requests.find((r) => r.key === 'POST /api/v1/auth/logout');
    expect(logout?.headers['X-CSRF-Token']).toBe('csrf-me');
  });

  it('renvoie à la connexion avec un message quand la session expire côté serveur', async () => {
    const { client } = loggedIn({ 'POST /api/v1/auth/logout': fail(401, 'SESSION_EXPIRED') });
    renderApp(client, '/compte');
    await screen.findByRole('heading', { level: 1, name: 'Mon compte' });
    await act(async () => {
      await client.call('logout').catch(() => undefined);
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeTruthy();
    expect(screen.getByText(/session a expiré/).closest('[role="status"]')).not.toBeNull();
  });

  it('impose le changement de mot de passe sans afficher la navigation', async () => {
    let mustChange = true;
    const { client, requests } = fakeApi({
      ...STATUS_OK,
      'GET /api/v1/auth/me': () => ok(meBody({ mustChangePassword: mustChange }))(),
      'POST /api/v1/auth/password': () => {
        mustChange = false;
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    const { container } = renderApp(client, '/produits');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Changer votre mot de passe' }),
    ).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Navigation principale' })).toBeNull();
    expect(await axeViolations(container)).toEqual([]);

    await user.type(screen.getByLabelText(/Mot de passe actuel/), 'temporaire-123');
    await user.type(screen.getByLabelText(/^Nouveau mot de passe/), 'Cabinet du Parc 2026');
    await user.type(screen.getByLabelText(/Confirmer/), 'autre chose');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le mot de passe' }));
    expect(
      screen.getByText('Le mot de passe ne doit pas contenir le nom du cabinet.'),
    ).toBeTruthy();
    expect(screen.getByText('Les deux mots de passe ne sont pas identiques.')).toBeTruthy();

    await user.clear(screen.getByLabelText(/^Nouveau mot de passe/));
    await user.type(screen.getByLabelText(/^Nouveau mot de passe/), 'pomme orage violon');
    await user.clear(screen.getByLabelText(/Confirmer/));
    await user.type(screen.getByLabelText(/Confirmer/), 'pomme orage violon');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le mot de passe' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Bonjour Dr Martin' }),
    ).toBeTruthy();
    expect(requests.find((r) => r.key === 'POST /api/v1/auth/password')?.body).toEqual({
      currentPassword: 'temporaire-123',
      newPassword: 'pomme orage violon',
    });
    expect(screen.getByText('Mot de passe modifié')).toBeTruthy();
  });

  it('masque l’administration aux utilisateurs et explique le refus', async () => {
    const { client } = loggedIn({}, meBody({ role: 'user' }));
    renderApp(client, '/admin/utilisateurs');
    expect(await screen.findByText('Accès réservé aux administrateurs')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).queryByRole('link', { name: 'Utilisateurs' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Produits' })).toBeTruthy();
  });

  it('affiche un écran clair si le serveur est injoignable', async () => {
    const { client } = fakeApi({});
    renderApp(client, '/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Serveur injoignable' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});

describe('mise en page', () => {
  it('marque la page courante et propose la barre basse sur téléphone', async () => {
    setViewportWidth(375);
    const { client } = loggedIn();
    const user = userEvent.setup();
    const { container } = renderApp(client, '/aide');
    expect(await screen.findByRole('heading', { level: 1, name: 'Aide' })).toBeTruthy();
    const bottom = screen.getByRole('navigation', { name: 'Navigation rapide' });
    expect(
      within(bottom)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Accueil', 'Scanner', 'Stock', 'Alertes']);
    const skip = screen.getByRole('link', { name: 'Aller au contenu principal' });
    expect(skip.getAttribute('href')).toBe('#contenu');
    expect(await axeViolations(container)).toEqual([]);

    await user.click(within(bottom).getByRole('link', { name: 'Accueil' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Bonjour Dr Martin' }),
    ).toBeTruthy();
    expect(within(bottom).getByRole('link', { name: 'Accueil' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(document.activeElement?.id).toBe('contenu');

    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    await user.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menu);
  });

  it('permet de choisir le thème sombre dans Mon compte', async () => {
    const { client } = loggedIn();
    const user = userEvent.setup();
    const { container } = renderApp(client, '/compte');
    await user.click(await screen.findByRole('radio', { name: /^Sombre/ }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('écran des lots branché (chargement puis erreur serveur lisible)', async () => {
    const { client } = loggedIn();
    renderApp(client, '/lots');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Lots et péremptions' }),
    ).toBeTruthy();
    expect(await screen.findByText('Chargement impossible')).toBeTruthy();
  });

  it('catalogue de composants sans violation axe, en clair et en sombre', async () => {
    const { client } = fakeApi(STATUS_OK);
    const user = userEvent.setup();
    const { container } = renderApp(client, '/composants');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Catalogue des composants' }),
    ).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Passer en thème sombre' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(await axeViolations(container)).toEqual([]);
  });
});
