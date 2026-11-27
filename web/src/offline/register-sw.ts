/**
 * Enregistrement du service worker (production, contexte sécurisé uniquement : HTTPS de confiance
 * ou localhost). Sans effet en développement et dans les navigateurs sans support.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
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
