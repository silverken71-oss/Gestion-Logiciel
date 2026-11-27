/**
 * Service worker écrit à la main (§7.1) : pré-cache de l'enveloppe applicative, réseau d'abord
 * pour la navigation, cache d'abord pour les fichiers de l'application. Les appels `/api/` ne
 * sont JAMAIS interceptés : aucune réponse de l'API (donnée de stock, session) n'est mise en cache.
 * Les données hors ligne vivent dans IndexedDB (voir store.ts), hors de portée du SW.
 *
 * `__PRECACHE__` et `__BUILD_ID__` sont remplacés au build par le plugin de `vite.config.ts`.
 */
import { classifyRequest } from './sw-routing.js';

// Types minimaux : le projet web compile avec la bibliothèque DOM, pas WebWorker.
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}
interface WorkerScope {
  location: Location;
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEventLike) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
}

const sw = self as unknown as WorkerScope;

declare const __PRECACHE__: string[];
declare const __BUILD_ID__: string;

const PREFIX = 'gs-shell-';
const CACHE = `${PREFIX}${__BUILD_ID__}`;
// « / » est dans le pré-cache (index.html n'est pas dans le bundle Vite à ce stade).
const SHELL_URL = '/';

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(__PRECACHE__))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const strategy = classifyRequest(
    {
      method: request.method,
      origin: url.origin,
      pathname: url.pathname,
      isNavigation: request.mode === 'navigate',
    },
    sw.location.origin,
  );
  if (strategy === 'bypass') return;

  if (strategy === 'navigate') {
    // Réseau d'abord ; hors ligne, la coquille de l'application (le routage est côté client).
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(SHELL_URL)) ?? Response.error()),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(async (hit) => {
      if (hit) return hit;
      const res = await fetch(request);
      // Seuls les fichiers fingerprintés de l'application sont ajoutés au cache.
      if (res.ok && url.pathname.startsWith('/assets/')) {
        const copy = res.clone();
        void caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return res;
    }),
  );
});
