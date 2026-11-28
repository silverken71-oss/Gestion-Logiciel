// Crochet de résolution Node : `./x.js` → `./x.ts` quand seul le source TypeScript existe.
// Permet de lancer le serveur sans compilation ni dépendance (Node 22.22+ avec
// --experimental-strip-types ; actif par défaut depuis Node 22.18).
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (
      err?.code === 'ERR_MODULE_NOT_FOUND' &&
      /^\.{1,2}\//.test(specifier) &&
      specifier.endsWith('.js')
    ) {
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
    }
    throw err;
  }
}
