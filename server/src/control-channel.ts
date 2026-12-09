/**
 * Canal d'arrêt sur l'entrée standard (RT3-10), utilisé par l'application de bureau qui lance le
 * serveur en processus enfant. Sous Windows, un « SIGTERM » envoyé par Node est un
 * `TerminateProcess` : ni fermeture de la base ni fin de sauvegarde. Le parent écrit donc
 * `arret <jeton>` sur le tube (seul le parent en détient l'extrémité d'écriture ; le jeton
 * aléatoire, transmis par l'environnement et non par la ligne de commande, authentifie en plus
 * la demande). La fermeture du tube (parent arrêté ou planté) déclenche aussi l'arrêt propre :
 * jamais de serveur orphelin qui garderait les ports.
 */
import { timingSafeEqual } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

export const CONTROL_TOKEN_ENV = 'GS_CONTROL_TOKEN';
export const MIN_CONTROL_TOKEN_LENGTH = 32;
const STOP_COMMAND = 'arret ';
const MAX_LINE = 512;

export type ControlEvent = 'arret' | 'fermeture';

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Surveille `input` : `onStop('arret')` sur une ligne `arret <jeton>` valide, `onStop('fermeture')`
 * à la fin du flux. Toute autre ligne est ignorée. Appelé au plus une fois.
 */
export function watchControlChannel(
  input: Readable,
  token: string,
  onStop: (event: ControlEvent) => void,
): void {
  if (token.length < MIN_CONTROL_TOKEN_LENGTH) throw new Error('jeton de contrôle trop court');
  let done = false;
  const lines = createInterface({ input, crlfDelay: Infinity });
  const stop = (event: ControlEvent): void => {
    if (done) return;
    done = true;
    // Libère l'entrée standard : sinon elle maintiendrait le processus en vie après l'arrêt.
    lines.close();
    input.destroy();
    onStop(event);
  };
  lines.on('line', (line) => {
    if (line.length > MAX_LINE || !line.startsWith(STOP_COMMAND)) return;
    if (sameToken(line.slice(STOP_COMMAND.length).trim(), token)) stop('arret');
  });
  lines.on('close', () => stop('fermeture'));
  input.on('error', () => stop('fermeture'));
}
