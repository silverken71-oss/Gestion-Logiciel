/**
 * Arguments de lancement acceptés par l'application installée (RT3-05, logique pure, testée).
 *
 * Liste BLANCHE : Chromium et Electron acceptent des commutateurs qui contournent la sécurité
 * (`--remote-debugging-port` : pilotage complet de la page, `--host-resolver-rules`,
 * `--proxy-server`, `--ignore-certificate-errors`, `--js-flags`, `--renderer-cmd-prefix`…). Les
 * fusibles n'en couvrent qu'une partie ; tout argument non prévu fait quitter l'application.
 */

/** Lancement à l'ouverture de session (fenêtre masquée). */
export const HIDDEN_ARG = '--hidden';
/**
 * Relance par l'installateur Windows après une mise à jour (`--force-run` de NSIS, ADR 0081) :
 * sans effet dans l'application, seulement accepté.
 */
export const UPDATED_ARG = '--updated';

export interface ArgsPolicy {
  platform: NodeJS.Platform;
  /** Constructions de test (crochets actifs) : `--no-sandbox` accepté (CI en root). */
  testHooks: boolean;
}

/**
 * Arguments refusés (vide = lancement accepté). `argv` = `process.argv.slice(1)` du paquet.
 *  - `--hidden` : lancement à l'ouverture de session ;
 *  - `--updated` : relance par l'installateur Windows après une mise à jour (ADR 0081) ;
 *  - macOS : `-psn_…` (identifiant de processus ajouté par le Finder sur d'anciens systèmes) ;
 *  - Linux : `--no-sandbox`, ajouté par l'intégration de bureau des AppImage (le bac à sable
 *    SUID ne peut pas fonctionner dans une AppImage) ; même privilège que l'utilisateur.
 */
export function refusedArguments(argv: readonly string[], policy: ArgsPolicy): string[] {
  return argv.filter((arg) => {
    if (arg === HIDDEN_ARG || arg === UPDATED_ARG) return false;
    if (policy.platform === 'darwin' && /^-psn_\d+_\d+$/.test(arg)) return false;
    if (arg === '--no-sandbox' && (policy.platform === 'linux' || policy.testHooks)) return false;
    return true;
  });
}

/** Commutateurs dangereux, refusés même s'ils arrivent par un autre canal que `argv`. */
export const DANGEROUS_SWITCHES: readonly string[] = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'remote-allow-origins',
  'inspect',
  'inspect-brk',
  'inspect-port',
  'js-flags',
  'host-resolver-rules',
  'host-rules',
  'proxy-server',
  'proxy-pac-url',
  'ignore-certificate-errors',
  'ignore-certificate-errors-spki-list',
  'disable-web-security',
  'allow-running-insecure-content',
  'user-data-dir',
  'load-extension',
  'renderer-cmd-prefix',
  'gpu-launcher',
  'utility-cmd-prefix',
  'browser-subprocess-path',
  'auto-open-devtools-for-tabs',
];
