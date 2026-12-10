/**
 * Confiance du poste principal envers SON serveur (RT3-01, RT3-07).
 *
 *  - Intégrité : l'exécutable serveur (hors ASAR) est comparé, avant chaque lancement, au SHA-256
 *    calculé à la construction et embarqué dans `main.cjs` (lui-même couvert par l'intégrité ASAR
 *    sous Windows et macOS).
 *  - Ports : refus de démarrer si un autre programme écoute déjà sur les ports du serveur, en IPv4
 *    comme en IPv6 (`127.0.0.1`, `0.0.0.0`, `::1`).
 *  - Authentification : la fenêtre ne charge que `https://127.0.0.1:<port>` et seule la CA locale
 *    est acceptée pour cet hôte. Cette CA est lue dans le dossier de données de l'application
 *    (0700, clé privée chiffrée) et doit avoir l'empreinte annoncée par NOTRE processus enfant sur
 *    sa sortie standard : un autre processus qui occupe le port ne peut pas présenter de certificat
 *    signé par elle. Aucune décision n'est prise sur une simple réponse HTTP en clair.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { parseCaPem, sameFingerprint, type CaResult } from './pinning.js';

/** SHA-256 (hexadécimal minuscule) d'un fichier, en flux. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

/** L'exécutable a-t-il l'empreinte attendue ? (`expected` vide : aucune empreinte embarquée) */
export async function verifyExecutable(path: string, expected: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    return 'empreinte de l’exécutable serveur absente de l’application';
  }
  let actual: string;
  try {
    actual = await sha256File(path);
  } catch {
    return `exécutable serveur introuvable : ${path}`;
  }
  return actual === expected ? null : `exécutable serveur modifié (SHA-256 ${actual})`;
}

/** Le port est-il libre sur cette adresse ? (adresse indisponible, ex. sans IPv6 : libre) */
export function portFree(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', (err: NodeJS.ErrnoException) => {
      resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT');
    });
    srv.listen({ host, port, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

export const LOOPBACK_ADDRESSES = ['127.0.0.1', '0.0.0.0', '::1'] as const;

/** Adresses `hôte:port` déjà occupées par un autre programme. */
export async function busyPorts(ports: readonly number[]): Promise<string[]> {
  const busy: string[] = [];
  for (const port of ports) {
    for (const host of LOOPBACK_ADDRESSES) {
      if (!(await portFree(host, port)))
        busy.push(host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`);
    }
  }
  return busy;
}

/** Fichier de la CA locale créée par le serveur dans son dossier de données. */
export function localCaFile(dataDir: string): string {
  return join(dataDir, 'tls', 'ca.crt');
}

/**
 * CA locale lue dans le dossier de données, acceptée seulement si son empreinte est celle que
 * notre processus enfant a annoncée.
 */
export function readLocalCa(dataDir: string, announced: string): CaResult {
  let text: string;
  try {
    text = readFileSync(localCaFile(dataDir), 'utf8');
  } catch {
    return { ok: false, error: 'certificat de la CA locale introuvable' };
  }
  const ca = parseCaPem(text);
  if (!ca.ok) return ca;
  if (!sameFingerprint(ca.fingerprint, announced)) {
    return { ok: false, error: 'la CA locale ne correspond pas à celle annoncée par le serveur' };
  }
  return ca;
}
