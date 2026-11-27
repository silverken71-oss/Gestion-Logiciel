// @vitest-environment jsdom
import '../test/dom.js';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfflineSnapshot } from '@gestion-stock/shared/schemas/offline';
import { ApiClient } from '../api/client.js';
import { ApiProvider } from '../api/api-context.js';
import { ApiError } from '../api/errors.js';
import { fakeApi, meBody, ok } from '../test/fake-api.js';
import { SessionProvider, useSession } from '../session/session-context.js';
import { emitSessionEnded } from '../session/session-events.js';
import { ConnectivityMonitor } from './connectivity.js';
import { computeLocalAlerts, createLocalLookup } from './local-lookup.js';
import { OfflineBanner } from './OfflineBanner.js';
import { OfflineProvider, useWriteGuard } from './OfflineProvider.js';
import { classifyRequest, isShellFile } from './sw-routing.js';
import { MemoryOfflineStore } from './store.js';
import { MAX_SNAPSHOT_AGE_MS, OfflineCache, refreshSnapshot } from './sync.js';
import { MemoryRouter } from 'react-router';
import { fireEvent } from '@testing-library/react';
import { RequireAuth } from '../app/guards.js';

const PASSWORD = 'Un-mot-de-passe-solide-2026!';
const USER = { id: 1, username: 'dr.martin' };

/** Cache déverrouillé pour l'utilisateur 1 (itérations réduites : tests). */
async function unlocked(store: MemoryOfflineStore, now: () => Date): Promise<OfflineCache> {
  const cache = new OfflineCache({ store, now, iterations: 1000 });
  await cache.unlockForUser(USER, PASSWORD);
  return cache;
}

const SNAPSHOT: OfflineSnapshot = {
  schemaVersion: 1,
  instanceId: 'a'.repeat(32),
  generatedAt: '2026-11-20T08:30:00.000Z',
  cabinetName: 'Cabinet du Parc',
  timezone: 'Europe/Paris',
  expiryTiers: [90, 30, 7],
  kitDefaults: { defaultKitPeriodDays: 30 },
  products: [
    {
      id: 1,
      name: 'Sérum physiologique',
      categoryName: 'Soins',
      stockUnit: 'unité',
      lowThreshold: 2,
      targetQty: 10,
      tracksLot: true,
      expiryRequired: true,
      coldChain: false,
      narcotic: false,
      sample: false,
      hadStock: true,
    },
  ],
  barcodes: [{ productId: 1, normalized: '03400930000014' }],
  locations: [
    { id: 1, name: 'Réserve', type: 'reserve', checkPeriodDays: null, lastCheckAt: null },
  ],
  lots: [{ id: 1, productId: 1, lotNumber: 'L1', expiryDate: '2026-11-25' }],
  stockLines: [{ lotId: 1, locationId: 1, quantity: 5 }],
  kitItems: [],
};

describe('alertes recalculées hors ligne', () => {
  it('ne signale pas de péremption à la date de l’instantané, mais PERIME à la date du jour', () => {
    const atSnapshot = computeLocalAlerts(SNAPSHOT, new Date('2026-11-20T09:00:00Z'));
    expect(atSnapshot.map((a) => a.type)).toEqual(['PEREMPTION_PROCHE']);
    const later = computeLocalAlerts(SNAPSHOT, new Date('2026-11-27T09:00:00Z'));
    expect(later.map((a) => a.type).sort()).toEqual(['PERIME', 'RUPTURE']);
    expect(later[0]?.severity).toBe('critical');
  });
});

describe('recherche et scan locaux', () => {
  const lookup = createLocalLookup(SNAPSHOT, new Date('2026-11-27T09:00:00Z'));

  it('recherche sans tenir compte des accents ni de la casse', () => {
    expect(lookup.search('SERUM').map((p) => p.id)).toEqual([1]);
    expect(lookup.search('inconnu')).toEqual([]);
  });

  it('retrouve un produit par GTIN (EAN-13) et exclut le lot périmé de la quantité utilisable', () => {
    expect(lookup.findByScan('3400930000014')?.id).toBe(1);
    expect(lookup.findByScan('0000000000000')).toBeNull();
    const s = lookup.summary(1);
    expect(s?.usableQuantity).toBe(0);
    expect(s?.expiredQuantity).toBe(5);
    expect(s?.state).toBe('RUPTURE');
  });
});

describe('cache hors ligne', () => {
  const T0 = new Date('2026-11-20T09:00:00Z');

  it('efface avant écriture si l’utilisateur change, et refuse la relecture par un autre', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => T0);
    await cache.write(1, SNAPSHOT);
    expect(await cache.read(2)).toBeNull();
    expect(await store.load()).toBeNull();
    await cache.write(1, SNAPSHOT);
    await cache.unlockForUser({ id: 2, username: 'autre' }, 'autre-mot-de-passe');
    expect(await store.load()).toBeNull();
    await cache.write(2, SNAPSHOT);
    expect((await store.load())?.userId).toBe(2);
  });

  it('efface un instantané de plus de 7 jours', async () => {
    const store = new MemoryOfflineStore();
    const old = await unlocked(store, () => T0);
    await old.write(1, SNAPSHOT);
    const later = new OfflineCache({
      store,
      iterations: 1000,
      now: () => new Date(Date.parse(SNAPSHOT.generatedAt) + MAX_SNAPSHOT_AGE_MS + 1),
    });
    expect(await later.lockedInfo()).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it('valide la réponse (schéma zod) et efface si la fonction est désactivée', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => T0);
    const good = {
      callConditional: () => Promise.resolve({ notModified: false, data: SNAPSHOT, etag: '"abc"' }),
    } as never;
    expect((await refreshSnapshot(good, cache, 1)).status).toBe('updated');
    const bad = {
      callConditional: () =>
        Promise.resolve({ notModified: false, data: { nope: true }, etag: null }),
    } as never;
    await expect(refreshSnapshot(bad, cache, 1)).rejects.toThrow();
    const off = {
      callConditional: () => Promise.reject(new ApiError('FORBIDDEN', 403)),
    } as never;
    expect((await refreshSnapshot(off, cache, 1)).status).toBe('disabled');
    expect(await store.load()).toBeNull();
  });
});

describe('revalidation de l’instantané (ETag)', () => {
  const T0 = new Date('2026-11-20T09:00:00Z');
  it('envoie If-None-Match et conserve le cache sur 304', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => T0);
    const seen: Array<string | null> = [];
    const first = {
      callConditional: (_n: string, etag: string | null) => {
        seen.push(etag);
        return Promise.resolve({ notModified: false, data: SNAPSHOT, etag: '"v1"' });
      },
    } as never;
    await refreshSnapshot(first, cache, 1);
    expect((await store.load())?.etag).toBe('"v1"');
    const second = {
      callConditional: (_n: string, etag: string | null) => {
        seen.push(etag);
        return Promise.resolve({ notModified: true });
      },
    } as never;
    const later = await unlocked(store, () => new Date(T0.getTime() + 60_000));
    const res = await refreshSnapshot(second, later, 1);
    expect(res.status).toBe('unchanged');
    expect(seen).toEqual([null, '"v1"']);
    const kept = await later.read(1);
    expect(kept?.snapshot).toEqual(SNAPSHOT);
    expect(kept?.meta.etag).toBe('"v1"');
    expect(kept?.meta.fetchedAt).toBe(new Date(T0.getTime() + 60_000).toISOString());
    expect((await store.load())?.date).toBe(kept?.meta.fetchedAt);
  });
});

describe('connectivité', () => {
  afterEach(() => vi.useRealTimers());

  it('bascule hors ligne sur échec, sonde toutes les 30 s et revient en ligne', async () => {
    vi.useFakeTimers();
    let up = false;
    const monitor = new ConnectivityMonitor(() => Promise.resolve(up), 30_000);
    const seen: string[] = [];
    monitor.subscribe((s) => seen.push(s));
    monitor.reportFailure();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(monitor.state).toBe('offline');
    up = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(monitor.state).toBe('online');
    expect(seen).toEqual(['offline', 'online']);
    monitor.dispose();
  });
});

describe('service worker : routage', () => {
  const base = { method: 'GET', origin: 'https://x', isNavigation: false };
  it('ne touche jamais à l’API ni aux écritures', () => {
    expect(classifyRequest({ ...base, pathname: '/api/v1/offline/snapshot' }, 'https://x')).toBe(
      'bypass',
    );
    expect(classifyRequest({ ...base, method: 'POST', pathname: '/a' }, 'https://x')).toBe(
      'bypass',
    );
    expect(classifyRequest({ ...base, origin: 'https://y', pathname: '/a.js' }, 'https://x')).toBe(
      'bypass',
    );
  });
  it('navigation réseau d’abord, assets cache d’abord, WASM exclu', () => {
    expect(
      classifyRequest({ ...base, isNavigation: true, pathname: '/produits' }, 'https://x'),
    ).toBe('navigate');
    expect(classifyRequest({ ...base, pathname: '/assets/a-1.js' }, 'https://x')).toBe(
      'cache-first',
    );
    expect(classifyRequest({ ...base, pathname: '/assets/z.wasm' }, 'https://x')).toBe('bypass');
    expect(isShellFile('/assets/z.wasm')).toBe(false);
    expect(isShellFile('/assets/a.js')).toBe(true);
  });
});

function Guard() {
  const g = useWriteGuard();
  return <button disabled={g.disabled}>Sortir</button>;
}

describe('intégration : bandeau, garde d’écriture et effacement à la déconnexion', () => {
  it('affiche le bandeau avec la date, désactive les actions, et efface à la déconnexion', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => new Date('2026-11-21T09:00:00Z'));
    await cache.write(1, SNAPSHOT);
    const monitor = new ConnectivityMonitor(() => Promise.resolve(false));
    const { client, requests } = fakeApi({
      'GET /api/v1/setup/status': ok({ needsSetup: false }),
      'GET /api/v1/auth/me': ok(meBody()),
      'GET /api/v1/offline/snapshot': ok(SNAPSHOT),
    });
    render(
      <ApiProvider client={client}>
        <SessionProvider offlineCache={cache}>
          <OfflineProvider monitor={monitor}>
            <OfflineBanner />
            <Guard />
          </OfflineProvider>
        </SessionProvider>
      </ApiProvider>,
    );
    await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false));
    await waitFor(() =>
      expect(requests.some((r) => r.key === 'GET /api/v1/offline/snapshot')).toBe(true),
    );
    monitor.reportFailure();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        'Hors ligne — données du 20/11 09:30',
      ),
    );
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);

    // Expiration : la clé est oubliée, le cache reste mais chiffré.
    emitSessionEnded('expired');
    expect(await store.load()).not.toBeNull();
    expect(cache.hasKeyFor(1)).toBe(false);
    emitSessionEnded('logout');
    await waitFor(async () => expect(await store.load()).toBeNull());
    monitor.dispose();
  });

  it('efface aussi à la révocation', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => new Date('2026-11-21T09:00:00Z'));
    await cache.write(1, SNAPSHOT);
    const { client } = fakeApi({
      'GET /api/v1/setup/status': ok({ needsSetup: false }),
      'GET /api/v1/auth/me': ok(meBody()),
      'GET /api/v1/offline/snapshot': ok(SNAPSHOT),
    });
    render(
      <ApiProvider client={client}>
        <SessionProvider>
          <OfflineProvider cache={cache} monitor={new ConnectivityMonitor()}>
            <p>ok</p>
          </OfflineProvider>
        </SessionProvider>
      </ApiProvider>,
    );
    emitSessionEnded('revoked');
    await waitFor(async () => expect(await store.load()).toBeNull());
  });
});

describe('démarrage hors ligne (serveur injoignable dès l’ouverture)', () => {
  it('RT2-01 : exige le mot de passe, refuse un mauvais, puis affiche les données', async () => {
    const store = new MemoryOfflineStore();
    const cache = await unlocked(store, () => new Date('2026-11-21T09:00:00Z'));
    await cache.write(1, SNAPSHOT, { displayName: 'Dr Martin' });
    cache.lock(); // nouvel onglet : aucune clé en mémoire
    const client = new ApiClient({
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const monitor = new ConnectivityMonitor(() => Promise.resolve(false));
    function Who() {
      const g = useWriteGuard();
      return <p>{g.disabled ? 'écriture bloquée' : 'écriture permise'}</p>;
    }
    render(
      <MemoryRouter>
        <ApiProvider client={client}>
          <SessionProvider offlineCache={cache}>
            <OfflineProvider monitor={monitor}>
              <RequireAuth>
                <OfflineBanner />
                <Who />
              </RequireAuth>
            </OfflineProvider>
          </SessionProvider>
        </ApiProvider>
      </MemoryRouter>,
    );
    // Aucune donnée sans authentification : écran de déverrouillage, identifiant pré-rempli.
    await screen.findByRole('heading', { name: 'Déverrouiller la consultation hors ligne' });
    expect(screen.queryByText('écriture bloquée')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^Identifiant/).value).toBe('dr.martin');

    fireEvent.change(screen.getByLabelText(/^Mot de passe/), {
      target: { value: 'mauvais-mot-de-passe' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Déverrouiller/ }));
    await screen.findByText('Identifiant ou mot de passe incorrect.');
    expect(screen.queryByText('écriture bloquée')).toBeNull();

    fireEvent.change(screen.getByLabelText(/^Mot de passe/), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole('button', { name: /Déverrouiller/ }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Hors ligne — données du'),
    );
    expect(screen.getByText('écriture bloquée')).toBeTruthy();
    monitor.dispose();
  });

  it('reste « injoignable » sans instantané local', async () => {
    const cache = new OfflineCache({ store: new MemoryOfflineStore() });
    const client = new ApiClient({
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    function State() {
      return <p>{useSession().state.status}</p>;
    }
    render(
      <ApiProvider client={client}>
        <SessionProvider offlineCache={cache}>
          <State />
        </SessionProvider>
      </ApiProvider>,
    );
    await waitFor(() => expect(screen.getByText('unreachable')).toBeTruthy());
  });
});
