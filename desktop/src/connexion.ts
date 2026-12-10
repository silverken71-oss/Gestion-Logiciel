/**
 * Connexion d'un poste secondaire au poste principal (RT3-03, RT3-02).
 *
 * La CA du poste principal est récupérée en clair (`/ca.crt`, réseau local) : elle n'est donc
 * acceptée que si le CODE DE VÉRIFICATION SAISI par l'utilisateur (lu sur l'écran Système ou
 * l'icône de notification du poste principal) correspond au code recalculé ici à partir de
 * l'empreinte SHA-256 complète de cette CA. Un attaquant du réseau ne voit pas ce code et ne peut
 * pas fabriquer une CA qui produise le même (80 bits) : sa CA est refusée avant tout épinglage.
 * Ensuite seulement, une connexion HTTPS avec cette CA doit réussir.
 */
import type { ServerAddress } from './address.js';
import type { SecondaireConfig } from './config.js';
import { checkHttps, fetchCa } from './net-client.js';
import type { CaResult } from './pinning.js';
import {
  matchesVerificationCode,
  normalizeVerificationCode,
} from '../../server/src/tls/verification-code.js';

export interface ConnexionDeps {
  fetchCa: (address: ServerAddress) => Promise<CaResult>;
  checkHttps: (address: ServerAddress, caPem: string) => Promise<boolean>;
}

export type ResultatConnexion =
  { ok: true; config: SecondaireConfig } | { ok: false; erreur: string };

export const ERREUR_CODE_FORME =
  'Saisissez les 16 caractères du code de vérification (4 groupes de 4), tels qu’affichés sur le poste principal.';
export const ERREUR_CODE_DIFFERENT =
  'Le code ne correspond pas au poste qui a répondu. Vérifiez le code et l’adresse. Si le code est juste, un autre appareil se fait peut-être passer pour le poste principal : ne continuez pas et prévenez la personne qui gère l’informatique.';

export async function connecterPostePrincipal(
  address: ServerAddress,
  code: string,
  deps: ConnexionDeps = { fetchCa, checkHttps },
): Promise<ResultatConnexion> {
  if (normalizeVerificationCode(code) === null) return { ok: false, erreur: ERREUR_CODE_FORME };
  const ca = await deps.fetchCa(address);
  if (!ca.ok) return { ok: false, erreur: ca.error };
  if (!matchesVerificationCode(ca.fingerprint, code)) {
    return { ok: false, erreur: ERREUR_CODE_DIFFERENT };
  }
  if (!(await deps.checkHttps(address, ca.pem))) {
    return {
      ok: false,
      erreur:
        'Connexion sécurisée impossible avec ce poste. Utilisez le nom ou l’adresse affichés dans l’écran Système du poste principal.',
    };
  }
  return {
    ok: true,
    config: {
      version: 1,
      mode: 'secondaire',
      host: address.host,
      httpsPort: address.httpsPort,
      caPem: ca.pem,
      caFingerprint: ca.fingerprint,
    },
  };
}
