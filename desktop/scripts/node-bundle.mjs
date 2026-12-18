/**
 * Options esbuild du processus principal et du préchargement (partagées par `build.mjs` et par
 * le test qui prouve l'absence des crochets de test dans les paquets livrés, RT3-04).
 */

/**
 * @param {{ version: string, testHooks: boolean, serverSha256: string, updatePublicKey?: string }} options
 */
export function nodeBundleOptions({ version, testHooks, serverSha256, updatePublicKey = '' }) {
  return {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    legalComments: 'none',
    logLevel: 'warning',
    // Repli des constantes : le code des crochets de test disparaît des paquets livrés.
    minifySyntax: true,
    define: {
      'process.env.GS_DESKTOP_VERSION': JSON.stringify(version),
      __GS_TEST_HOOKS__: JSON.stringify(testHooks),
      __GS_SERVER_SHA256__: JSON.stringify(serverSha256),
      __GS_UPDATE_PUBLIC_KEY__: JSON.stringify(updatePublicKey),
    },
  };
}
