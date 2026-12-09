/**
 * Réglage commun des tests (Vitest `setupFiles`). Pour les tests du DOM (jsdom) : délai des
 * requêtes asynchrones de Testing Library (`findBy…`, `waitFor`) porté de 1 s à 5 s, pour les
 * exécuteurs lents de la CI (macOS Intel sous charge, workflow Release) ; sans effet sinon.
 */
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/dom');
  configure({ asyncUtilTimeout: 5000 });
}

export {};
