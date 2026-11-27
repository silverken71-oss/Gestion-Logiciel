// @vitest-environment jsdom
import '../test/dom.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from '../api/client.js';
import { AppProviders } from '../app.js';
import { AppRoutes } from '../router.js';
import { axeViolations } from '../test/axe.js';
import { fail, fakeApi, meBody, ok, type Handler } from '../test/fake-api.js';
import { entryLineProblems } from './stock/EntryPage.js';
import { parseTiers } from './admin/SettingsPage.js';

const API = '/api/v1';
const STATUS_OK = { [`GET ${API}/setup/status`]: ok({ needsSetup: false }) };

function renderApp(client: ApiClient, route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AppProviders client={client}>
        <AppRoutes />
      </AppProviders>
    </MemoryRouter>,
  );
}

function loggedIn(extra: Record<string, Handler> = {}, role: 'admin' | 'user' = 'admin') {
  return fakeApi({ ...STATUS_OK, [`GET ${API}/auth/me`]: ok(meBody({ role })), ...extra });
}

const iso = (offset: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const PRODUCT = {
  id: 7,
  name: 'Gants nitrile',
  category: { id: 1, name: 'Consommables' },
  stockUnit: 'boîte',
  packSize: 10,
  lowThreshold: 5,
  targetQty: 20,
  supplier: null,
  tracksLot: true,
  expiryRequired: true,
  coldChain: false,
  narcotic: false,
  sample: false,
  hadStock: true,
  notes: null,
  isArchived: false,
  version: 3,
  totalQty: 12,
  state: 'OK',
  barcodes: [],
  stockLines: [
    {
      lotId: 11,
      lotNumber: 'G1',
      expiryDate: iso(20),
      location: { id: 2, name: 'Réserve', type: 'reserve' },
      quantity: 12,
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const LOCATIONS = [
  {
    id: 2,
    name: 'Réserve',
    type: 'reserve',
    checkPeriodDays: null,
    isArchived: false,
    lastCheckAt: null,
    checkOverdueDays: null,
  },
  {
    id: 3,
    name: 'Frigo',
    type: 'frigo',
    checkPeriodDays: null,
    isArchived: false,
    lastCheckAt: null,
    checkOverdueDays: null,
  },
];

const MOVEMENT = {
  id: 90,
  operationId: 'x',
  lineNo: 1,
  type: 'ENTREE',
  product: { id: 7, name: 'Gants nitrile' },
  lot: { id: 11, lotNumber: 'G1', expiryDate: iso(20) },
  fromLocation: null,
  toLocation: { id: 2, name: 'Réserve' },
  quantity: 12,
  reason: null,
  note: null,
  fefoOverride: false,
  cancelsMovementId: null,
  cancelledByMovementId: null,
  inventorySessionId: null,
  user: { id: 1, displayName: 'Dr Martin' },
  occurredAt: '2026-11-27T08:00:00.000Z',
  createdAt: '2026-11-27T08:00:00.000Z',
};

describe('tableau de bord', () => {
  it('affiche les chiffres clés, les produits à recommander et bientôt périmés', async () => {
    const { client } = loggedIn({
      [`GET ${API}/alerts/summary`]: ok({
        critical: 1,
        warning: 2,
        info: 0,
        byType: { RUPTURE: 1, STOCK_BAS: 2, CONTROLE_TROUSSE_RETARD: 1 },
      }),
      [`GET ${API}/stock`]: ok({
        items: [
          {
            product: {
              id: 7,
              name: 'Gants nitrile',
              stockUnit: 'boîte',
              coldChain: false,
              narcotic: false,
            },
            lot: { id: 11, lotNumber: 'G1', expiryDate: iso(6) },
            location: { id: 2, name: 'Réserve', type: 'reserve' },
            quantity: 4,
            state: 'PEREMPTION_PROCHE',
            daysToExpiry: 6,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 8,
      }),
      [`GET ${API}/orders/suggestions`]: ok({
        groups: [
          {
            supplier: 'Pharma Plus',
            lines: [
              {
                productId: 8,
                productName: 'Seringues 5 mL',
                stockUnit: 'boîte',
                packSize: 1,
                totalQty: 0,
                lowThreshold: 5,
                targetQty: 20,
                suggestedQty: 20,
                reasons: ['RUPTURE'],
              },
            ],
          },
        ],
      }),
    });
    const { container } = renderApp(client, '/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Bonjour Dr Martin' }),
    ).toBeTruthy();
    expect(await screen.findByText('Seringues 5 mL')).toBeTruthy();
    expect(screen.getByText('Périme dans 6 j')).toBeTruthy();
    const ruptures = screen.getByRole('link', { name: /Ruptures/ });
    expect(within(ruptures).getByText('1')).toBeTruthy();
    expect(ruptures.getAttribute('href')).toBe('/alertes?type=RUPTURE');
    expect(screen.getByRole('link', { name: 'Entrée de stock', hidden: false })).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('signale une erreur de chargement sans casser la page', async () => {
    const { client } = loggedIn({
      [`GET ${API}/alerts/summary`]: fail(500, 'INTERNAL_ERROR'),
      [`GET ${API}/stock`]: fail(500, 'INTERNAL_ERROR'),
      [`GET ${API}/orders/suggestions`]: fail(500, 'INTERNAL_ERROR'),
    });
    renderApp(client, '/');
    expect((await screen.findAllByRole('button', { name: 'Réessayer' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Bonjour Dr Martin' })).toBeTruthy();
  });
});

describe('entrée de stock', () => {
  it('valide les champs obligatoires puis envoie l’entrée avec un identifiant d’opération', async () => {
    const { client, requests } = loggedIn({
      [`GET ${API}/locations`]: ok(LOCATIONS),
      [`GET ${API}/products/7`]: ok(PRODUCT),
      [`POST ${API}/movements/entries`]: () => ({
        status: 201,
        body: { operationId: 'o', movements: [MOVEMENT] },
      }),
    });
    const user = userEvent.setup();
    const { container } = renderApp(client, '/entree?produit=7');
    expect(await screen.findByLabelText(/Numéro de lot/)).toBeTruthy();
    expect(await axeViolations(container)).toEqual([]);

    await user.click(screen.getByRole('button', { name: /Enregistrer l’entrée/ }));
    expect(screen.getByText('Le numéro de lot est obligatoire pour ce produit.')).toBeTruthy();
    expect(requests.some((r) => r.key === `POST ${API}/movements/entries`)).toBe(false);

    await user.type(screen.getByLabelText(/Numéro de lot/), 'G9');
    await user.type(screen.getByLabelText(/Date de péremption/), '01012028');
    await user.click(screen.getByRole('button', { name: /Enregistrer l’entrée/ }));
    expect((await screen.findAllByText('Entrée enregistrée')).length).toBeGreaterThan(0);
    const sent = requests.find((r) => r.key === `POST ${API}/movements/entries`)?.body as {
      operationId: string;
      lines: Array<Record<string, unknown>>;
    };
    expect(sent.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.lines[0]).toMatchObject({
      productId: 7,
      locationId: 2,
      lotNumber: 'G9',
      expiryDate: '2028-01-01',
      quantity: 1,
      unit: 'stock',
    });
  });

  it('exige la confirmation chaîne du froid hors frigo', () => {
    const cold = { ...PRODUCT, coldChain: true, tracksLot: false, expiryRequired: false };
    const base = {
      product: cold as never,
      locationId: 2,
      lotNumber: '',
      expiryDate: null,
      quantity: 1,
      confirmCold: false,
    };
    expect(entryLineProblems(base, { type: 'reserve' }).cold).toBeTruthy();
    expect(entryLineProblems({ ...base, confirmCold: true }, { type: 'reserve' })).toEqual({});
    expect(entryLineProblems(base, { type: 'frigo' })).toEqual({});
  });
});

describe('sortie de stock', () => {
  it('montre l’aperçu FEFO et envoie la sortie ; la dérogation est exigée pour un autre lot', async () => {
    const product = {
      ...PRODUCT,
      stockLines: [
        { lotId: 11, lotNumber: 'G1', expiryDate: iso(20), location: LOCATIONS[0]!, quantity: 5 },
        { lotId: 12, lotNumber: 'G2', expiryDate: iso(300), location: LOCATIONS[0]!, quantity: 8 },
      ],
    };
    const { client, requests } = loggedIn({
      [`GET ${API}/products/7`]: ok(product),
      [`POST ${API}/movements/exits/preview`]: ok({
        available: 13,
        allocation: [{ lotId: 11, lotNumber: 'G1', expiryDate: iso(20), quantity: 1 }],
      }),
      [`POST ${API}/movements/exits`]: () => ({
        status: 201,
        body: { operationId: 'o', movements: [{ ...MOVEMENT, type: 'SORTIE', quantity: 1 }] },
      }),
    });
    const user = userEvent.setup();
    renderApp(client, '/sortie?produit=7');
    expect(await screen.findByText('Lots qui seront utilisés')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('rowheader', { name: 'G1' })).toBeTruthy());

    await user.selectOptions(screen.getByLabelText(/Imposer un lot précis/), '12');
    await user.click(screen.getByRole('button', { name: /^Sortir/ }));
    expect(screen.getByText(/Confirmez la sortie d’un lot/)).toBeTruthy();
    expect(requests.some((r) => r.key === `POST ${API}/movements/exits`)).toBe(false);

    await user.click(screen.getByLabelText(/dérogation FEFO/));
    await user.click(screen.getByRole('button', { name: /^Sortir/ }));
    expect((await screen.findAllByText('Sortie enregistrée')).length).toBeGreaterThan(0);
    expect(requests.find((r) => r.key === `POST ${API}/movements/exits`)?.body).toMatchObject({
      productId: 7,
      locationId: 2,
      quantity: 1,
      reason: 'SOIN',
      lotId: 12,
      confirmFefoOverride: true,
    });
  });

  it('affiche l’erreur du serveur en français (stock insuffisant)', async () => {
    const { client } = loggedIn({
      [`GET ${API}/products/7`]: ok(PRODUCT),
      [`POST ${API}/movements/exits/preview`]: ok({
        available: 12,
        allocation: [{ lotId: 11, lotNumber: 'G1', expiryDate: iso(20), quantity: 1 }],
      }),
      [`POST ${API}/movements/exits`]: () => ({
        status: 409,
        body: { error: { code: 'STOCK_INSUFFICIENT', message: 'x', details: { available: 3 } } },
      }),
    });
    const user = userEvent.setup();
    renderApp(client, '/sortie?produit=7');
    await user.click(await screen.findByRole('button', { name: /^Sortir/ }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => a.textContent?.includes('Stock insuffisant : 3 disponibles'))).toBe(
      true,
    );
  });
});

describe('produits', () => {
  const list = (items: unknown[]) => ok({ items, total: items.length, page: 1, pageSize: 25 });
  const item = {
    id: 7,
    name: 'Gants nitrile',
    category: { id: 1, name: 'Consommables' },
    stockUnit: 'boîte',
    totalQty: 12,
    lowThreshold: 5,
    state: 'STOCK_BAS',
    nearestExpiry: iso(20),
    coldChain: false,
    narcotic: false,
    sample: false,
    isArchived: false,
  };

  it('liste filtrable avec état vide explicite', async () => {
    let query = '';
    const { client } = loggedIn({
      [`GET ${API}/categories`]: ok([]),
      [`GET ${API}/products`]: ({ url }) => {
        query = url;
        return url.includes('q=zzz') ? list([])() : list([item])();
      },
    });
    const user = userEvent.setup();
    const { container } = renderApp(client, '/produits');
    expect(await screen.findByRole('link', { name: 'Gants nitrile' })).toBeTruthy();
    expect(screen.getAllByText('Stock bas').length).toBeGreaterThan(0);
    expect(await axeViolations(container)).toEqual([]);
    await user.type(screen.getByLabelText('Recherche'), 'zzz');
    expect(await screen.findByText('Aucun produit ne correspond')).toBeTruthy();
    expect(query).toContain('q=zzz');
  });

  it('création : validation locale puis envoi', async () => {
    let body: unknown;
    const { client } = loggedIn({
      [`GET ${API}/categories`]: ok([
        {
          id: 1,
          name: 'Consommables',
          defaultTracksLot: true,
          defaultExpiryRequired: true,
          isArchived: false,
        },
      ]),
      [`POST ${API}/products`]: ({ body: b }) => {
        body = b;
        return { status: 201, body: PRODUCT };
      },
      [`GET ${API}/products/7`]: ok(PRODUCT),
    });
    const user = userEvent.setup();
    renderApp(client, '/produits/nouveau');
    await user.click(await screen.findByRole('button', { name: 'Créer le produit' }));
    expect(screen.getByText('Saisissez le nom du produit.')).toBeTruthy();
    await user.type(screen.getByLabelText(/Nom du produit/), 'Gants nitrile');
    await user.selectOptions(screen.getByLabelText(/Catégorie/), '1');
    await user.click(screen.getByRole('button', { name: 'Créer le produit' }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ name: 'Gants nitrile', categoryId: 1, tracksLot: true });
    expect(await screen.findByRole('heading', { level: 1, name: 'Gants nitrile' })).toBeTruthy();
  });
});

describe('administration', () => {
  it('refuse l’accès aux écrans d’administration à un utilisateur simple', async () => {
    const { client } = loggedIn({}, 'user');
    renderApp(client, '/admin/utilisateurs');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 1, name: 'Utilisateurs' })).toBeNull(),
    );
  });

  it('import CSV : vérification à blanc puis import avec le jeton', async () => {
    const calls: string[] = [];
    const { client } = loggedIn({
      [`POST ${API}/imports/products`]: ({ url }) => {
        calls.push(url);
        return url.includes('mode=commit')
          ? { status: 200, body: { mode: 'commit', imported: 2 } }
          : {
              status: 200,
              body: {
                mode: 'dry-run',
                token: 'a'.repeat(20),
                totalRows: 2,
                validRows: 2,
                errors: [],
              },
            };
      },
    });
    const user = userEvent.setup();
    renderApp(client, '/admin/import');
    const input = await screen.findByLabelText(/Fichier CSV/);
    await user.upload(input, new File(['"nom"'], 'produits.csv', { type: 'text/csv' }));
    const verify = screen.getByRole('button', { name: 'Vérifier sans importer' });
    await waitFor(() => expect((verify as HTMLButtonElement).disabled).toBe(false));
    await user.click(verify);
    await user.click(await screen.findByRole('button', { name: 'Importer 2 produit(s)' }));
    expect((await screen.findAllByText('Import terminé')).length).toBeGreaterThan(0);
    expect(calls[0]).toContain('mode=dry-run');
    expect(calls[1]).toContain('mode=commit');
    expect(calls[1]).toContain(`token=${'a'.repeat(20)}`);
  });

  it('paramètres : paliers de péremption', () => {
    expect(parseTiers('90, 30, 7')).toEqual([90, 30, 7]);
    expect(parseTiers('90 90')).toBeNull();
    expect(parseTiers('0')).toBeNull();
    expect(parseTiers('1,2,3,4,5')).toBeNull();
    expect(parseTiers('abc')).toBeNull();
  });
});
