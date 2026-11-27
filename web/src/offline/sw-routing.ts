/**
 * Décision de mise en cache du service worker (§5.13, §7.1), pure et testable.
 * Règle absolue : aucune réponse `/api/` n'est jamais interceptée ni mise en cache.
 */
export type SwStrategy = 'bypass' | 'navigate' | 'cache-first';

export interface SwRequestInfo {
  method: string;
  /** Origine de la requête. */
  origin: string;
  pathname: string;
  /** `request.mode === 'navigate'`. */
  isNavigation: boolean;
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

export function classifyRequest(req: SwRequestInfo, selfOrigin: string): SwStrategy {
  if (req.method !== 'GET' || req.origin !== selfOrigin) return 'bypass';
  if (isApiPath(req.pathname) || req.pathname === '/sw.js') return 'bypass';
  if (req.isNavigation) return 'navigate';
  // Le moteur WASM de lecture des codes-barres est volumineux : jamais pré-caché.
  if (req.pathname.endsWith('.wasm')) return 'bypass';
  return 'cache-first';
}

/** Fichiers du pré-cache : enveloppe applicative seulement (pas de WASM, de carte source ni de SW). */
export function isShellFile(path: string): boolean {
  return !/\.(wasm|map)$/.test(path) && path !== '/sw.js';
}
