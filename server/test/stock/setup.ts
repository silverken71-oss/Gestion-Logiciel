/**
 * Environnement de test du lot Stock : application de test + données de référence insérées en SQL
 * direct (fixtures), sans dépendre du code du catalogue (WP2).
 */
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { vi } from 'vitest';
import type { AlertsService } from '../../src/modules/alerts/service.js';
import type { Tx } from '../../src/db/tx.js';
import {
  categoryId,
  insertLocation,
  insertProduct,
  insertUser,
  stockOf,
} from '../helpers/fixtures.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

export interface StockEnv {
  t: TestApp;
  alerts: { onStockChanged: ReturnType<typeof vi.fn> };
  ids: {
    admin: number;
    user: number;
    other: number;
    med: number; // suivi par lot + péremption obligatoire
    hygiene: number; // ni lot ni péremption
    vaccine: number; // chaîne du froid
    reserve: number;
    soin: number;
    frigo: number;
    kit: number;
  };
  as(who: 'admin' | 'user' | 'other' | null): void;
  req(opts: InjectOptions): Promise<LightMyRequestResponse>;
  post(url: string, payload: unknown): Promise<LightMyRequestResponse>;
  put(url: string, payload: unknown): Promise<LightMyRequestResponse>;
  httpGet(url: string): Promise<LightMyRequestResponse>;
  stock(lotId: number, locationId: number): number;
  tx<T>(fn: (tx: Tx) => T): T;
}

let counter = 0;
/** UUID v4 unique pour les tests. */
export function opId(): string {
  counter++;
  return `10000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}

export async function createStockEnv(): Promise<StockEnv> {
  const onStockChanged = vi.fn();
  const alerts: AlertsService = {
    onStockChanged,
    recomputeAll: vi.fn(),
    list: vi.fn(),
    summary: vi.fn(),
  };
  const t = await createTestApp({ services: { alerts } });
  const run = <T>(fn: (tx: Tx) => T): T => t.deps.withTx<T>((tx) => fn(tx) as never);

  const ids = run((tx) => {
    const admin = insertUser(tx, { username: 'admin', role: 'admin', displayName: 'Admin' });
    const user = insertUser(tx, { username: 'infirmiere', displayName: 'Infirmière' });
    const other = insertUser(tx, { username: 'autre', displayName: 'Autre' });
    const med = insertProduct(tx, {
      name: 'Paracétamol 500 mg',
      createdBy: admin,
      lowThreshold: 5,
    });
    tx.run(
      'UPDATE products SET tracks_lot = 1, expiry_required = 1, pack_size = 10, target_qty = 30, supplier = ? WHERE id = ?',
      ['Grossiste A', med],
    );
    const hygiene = insertProduct(tx, {
      name: 'Gants nitrile',
      createdBy: admin,
      categoryId: categoryId(tx, 'Hygiène'),
    });
    const vaccine = insertProduct(tx, {
      name: 'Vaccin grippe',
      createdBy: admin,
      categoryId: categoryId(tx, 'Vaccin'),
    });
    tx.run('UPDATE products SET tracks_lot = 1, expiry_required = 1, cold_chain = 1 WHERE id = ?', [
      vaccine,
    ]);
    return {
      admin,
      user,
      other,
      med,
      hygiene,
      vaccine,
      reserve: insertLocation(tx, { name: 'Réserve', type: 'reserve' }),
      soin: insertLocation(tx, { name: 'Salle de soin', type: 'salle_soin' }),
      frigo: insertLocation(tx, { name: 'Frigo', type: 'frigo' }),
      kit: insertLocation(tx, { name: 'Trousse urgence', type: 'trousse_urgence' }),
    };
  });

  const env: StockEnv = {
    t,
    alerts: { onStockChanged },
    ids,
    as(who) {
      if (who === null) t.asUser(null);
      else t.asUser({ userId: ids[who], role: who === 'admin' ? 'admin' : 'user' });
    },
    req: (opts) => t.app.inject(opts),
    post: (url, payload) => t.app.inject({ method: 'POST', url, payload: payload as object }),
    put: (url, payload) => t.app.inject({ method: 'PUT', url, payload: payload as object }),
    httpGet: (url) => t.app.inject({ method: 'GET', url }),
    stock: (lotId, locationId) => run((tx) => stockOf(tx, lotId, locationId) ?? 0),
    tx: run,
  };
  env.as('user');
  return env;
}

/** Entrée simple via l'API ; renvoie l'identifiant du lot. */
export async function receive(
  env: StockEnv,
  line: {
    productId: number;
    locationId: number;
    quantity: number;
    lotNumber?: string;
    expiryDate?: string;
    confirmColdChain?: boolean;
  },
): Promise<number> {
  const res = await env.post('/api/v1/movements/entries', {
    operationId: opId(),
    lines: [{ unit: 'stock', ...line }],
  });
  if (res.statusCode !== 201) throw new Error(`entrée refusée : ${res.body}`);
  const body: { movements: { lot: { id: number } }[] } = res.json();
  return body.movements[0]!.lot.id;
}
