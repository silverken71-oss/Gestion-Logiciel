/** Nom de la seule politique Trusted Types autorisée par la CSP (`trusted-types gs-sw`). */
export const SW_POLICY_NAME = 'gs-sw';
export const SW_URL = '/sw.js';

interface ScriptUrlPolicy {
  createScriptURL(input: string): unknown;
}
interface TrustedTypesApi {
  createPolicy(
    name: string,
    rules: { createScriptURL: (input: string) => string },
  ): ScriptUrlPolicy;
}

/**
 * URL du service worker sous Trusted Types : politique nommée n'acceptant que l'URL exacte
 * `/sw.js`. Sans Trusted Types (navigateur sans support), la chaîne est utilisée telle quelle.
 */
export function swScriptUrl(
  tt: TrustedTypesApi | undefined = (globalThis as { trustedTypes?: TrustedTypesApi }).trustedTypes,
): unknown {
  if (!tt) return SW_URL;
  const policy = tt.createPolicy(SW_POLICY_NAME, {
    createScriptURL: (input) => {
      if (input !== SW_URL) throw new TypeError('URL de service worker refusée');
      return input;
    },
  });
  return policy.createScriptURL(SW_URL);
}

/**
 * Enregistrement du service worker (production, contexte sécurisé uniquement : HTTPS de confiance
 * ou localhost). Sans effet en développement et dans les navigateurs sans support.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(swScriptUrl() as string, { scope: '/' }).catch(() => {
      // Le SW est facultatif : l'application fonctionne sans (pas de mode hors ligne du shell).
    });
  });
}

/** Désinscrit le SW et vide ses caches (consultation hors ligne désactivée par l'admin). */
export async function unregisterServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.map((r) => r.unregister()));
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('gs-shell-')).map((k) => caches.delete(k)));
}
