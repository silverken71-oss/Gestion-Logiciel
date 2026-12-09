/**
 * Constantes fixées à la construction par esbuild (`scripts/build.mjs`, option `define`).
 *  - `__GS_TEST_HOOKS__` : crochets du test de démarrage (`GS_DESKTOP_SMOKE*`). `false` dans les
 *    paquets livrés : le code correspondant est éliminé du bundle (RT3-04).
 *  - `__GS_SERVER_SHA256__` : SHA-256 de l'exécutable serveur embarqué, vérifié avant chaque
 *    lancement (RT3-07) ; chaîne vide si l'exécutable n'existait pas à la construction.
 */
declare const __GS_TEST_HOOKS__: boolean;
declare const __GS_SERVER_SHA256__: string;
