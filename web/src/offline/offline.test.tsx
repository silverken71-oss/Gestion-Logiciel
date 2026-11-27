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
    const cache = new OfflineCache({ store, now: () => T0 });
    await cache.write(1, SNAPSHOT);
    expect(await cache.read(2)).toBeNull();
    expect(await store.load()).toBeNull();
    await cache.write(1, SNAPSHOT);
    await cache.write(2, SNAPSHOT);
    expect((await store.load())?.meta.userId).toBe(2);
  });

  it('efface un instantané de plus de 7 jours', async () => {
    const store = new MemoryOfflineStore();
    const old = new OfflineCache({ store, now: () => T0 });
    await old.write(1, SNAPSHOT);
    const later = new OfflineCache({
      store,
      now: () => new Date(Date.parse(SNAPSHOT.generatedAt) + MAX_SNAPSHOT_AGE_MS + 1),
    });
    expect(await later.read(1)).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it('valide la réponse (schéma zod) et efface si la fonction est désactivée', async () => {
    const store = new MemoryOfflineStore();
    const cache = new OfflineCache({ store, now: () => T0 });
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
    const cache = new OfflineCache({ store, now: () => T0 });
    const seen: Array<string | null> = [];
    const first = {
      callConditional: (_n: string, etag: string | null) => {
        seen.push(etag);
        return Promise.resolve({ notModified: false, data: SNAPSHOT, etag: '"v1"' });
      },
    } as never;
    await refreshSnapshot(first, cache, 1);
    expect((await store.load())?.meta.etag).toBe('"v1"');
    const second = {
      callConditional: (_n: string, etag: string | null) => {
        seen.push(etag);
        return Promise.resolve({ notModified: true });
      },
    } as never;
    const later = new OfflineCache({ store, now: () => new Date(T0.getTime() + 60_000) });
    const res = await refreshSnapshot(second, later, 1);
    expect(res.status).toBe('unchanged');
    expect(seen).toEqual([null, '"v1"']);
    const kept = await store.load();
    expect(kept?.snapshot).toEqual(SNAPSHOT);
    expect(kept?.meta.etag).toBe('"v1"');
    expect(kept?.meta.fetchedAt).toBe(new Date(T0.getTime() + 60_000).toISOString());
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
    const cache = new OfflineCache({ store, now: () => new Date('2026-11-21T09:00:00Z') });
    await cache.write(1, SNAPSHOT);
    const monitor = new ConnectivityMonitor(() => Promise.resolve(false));
    const { client } = fakeApi({
      'GET /api/v1/setup/status': ok({ needsSetup: false }),
      'GET /api/v1/auth/me': ok(meBody()),
      'GET /api/v1/offline/snapshot': ok(SNAPSHOT),
    });
    render(
      <ApiProvider client={client}>
        <SessionProvider>
          <OfflineProvider cache={cache} monitor={monitor}>
            <OfflineBanner />
            <Guard />
          </OfflineProvider>
        </SessionProvider>
      </ApiProvider>,
    );
    await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false));
    monitor.reportFailure();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        'Hors ligne — données du 20/11 09:30',
      ),
    );
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);

    emitSessionEnded('expired');
    expect(await store.load()).not.toBeNull();
    emitSessionEnded('logout');
    await waitFor(async () => expect(await store.load()).toBeNull());
    monitor.dispose();
  });

  it('efface aussi à la révocation', async () => {
    const store = new MemoryOfflineStore();
    const cache = new OfflineCache({ store, now: () => new Date('2026-11-21T09:00:00Z') });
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
  it('ouvre une session limitée avec bandeau et données, sans écriture possible', async () => {
    const store = new MemoryOfflineStore();
    const cache = new OfflineCache({ store, now: () => new Date('2026-11-21T09:00:00Z') });
    await cache.write(1, SNAPSHOT, { displayName: 'Dr Martin' });
    const client = new ApiClient({
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const monitor = new ConnectivityMonitor(() => Promise.resolve(false));
    function Who() {
      const g = useWriteGuard();
      return <p>{g.disabled ? 'écriture bloquée' : 'écriture permise'}</p>;
    }
    render(
      <ApiProvider client={client}>
        <SessionProvider offlineCache={cache}>
          <OfflineProvider cache={cache} monitor={monitor}>
            <OfflineBanner />
            <Who />
          </OfflineProvider>
        </SessionProvider>
      </ApiProvider>,
    );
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
