/**
 * En-têtes HTTP de sécurité posés sur TOUTES les réponses (§5.7), erreurs et 404 comprises.
 * Aucun en-tête `Server` / `X-Powered-By`. `Cache-Control: no-store` par défaut (API) ; une route
 * statique peut poser son propre `Cache-Control` (assets fingerprintés, `/sw.js`).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  'trusted-types gs-sw',
  'upgrade-insecure-requests',
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  // Sans `includeSubDomains` ni `preload`, volontairement (RT2-04, rapport red team n°2) : servi sur
  // IP (HSTS ignoré par les navigateurs, RFC 6797 §8.1.1), sur le nom du PC, `<pc>.local` et
  // `localhost`, qui n'ont pas de sous-domaines légitimes ; sur `localhost` la directive imposerait
  // HTTPS à tout service `*.localhost` du poste. Cookie `__Host-` : pas d'injection par sous-domaine.
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(), usb=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

export const DEFAULT_CACHE_CONTROL = 'no-store';

interface HeaderReply {
  header(name: string, value: string): unknown;
  getHeader(name: string): unknown;
  removeHeader(name: string): unknown;
}

export function applySecurityHeaders(reply: HeaderReply): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
  if (reply.getHeader('cache-control') === undefined)
    reply.header('cache-control', DEFAULT_CACHE_CONTROL);
  reply.removeHeader('server');
  reply.removeHeader('x-powered-by');
}
