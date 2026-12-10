/**
 * Épinglage de la CA du cabinet sur un poste secondaire (TOFU, logique pure, testée).
 *
 * Le poste secondaire récupère `/ca.crt` du poste principal, affiche son empreinte SHA-256 que
 * l'utilisateur compare à celle de l'écran Système du poste principal, puis l'épingle. Ensuite,
 * pour CE nom d'hôte uniquement, un certificat serveur n'est accepté que s'il est émis ET signé
 * par cette CA, valide à la date du jour et au nom de l'hôte. Les autres hôtes gardent la
 * vérification normale de Chromium : la vérification TLS n'est jamais désactivée globalement.
 */
import { X509Certificate } from 'node:crypto';
import { isIPv4 } from 'node:net';

/** Codes attendus par `session.setCertificateVerifyProc`. */
export const CERT_ACCEPT = 0;
export const CERT_REJECT = -2;
export const CERT_DEFAULT = -3;
export type CertDecision = typeof CERT_ACCEPT | typeof CERT_REJECT | typeof CERT_DEFAULT;

export const MAX_CA_PEM_BYTES = 16 * 1024;

export interface PinnedCa {
  host: string;
  caPem: string;
}

export type CaResult =
  { ok: true; pem: string; fingerprint: string } | { ok: false; error: string };

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/g;

/** Empreinte au format de l'écran Système : hexadécimal majuscule séparé par « : ». */
export function fingerprintOf(cert: X509Certificate): string {
  return cert.fingerprint256.toUpperCase();
}

function inValidity(cert: X509Certificate, now: Date): boolean {
  const from = Date.parse(cert.validFrom);
  const to = Date.parse(cert.validTo);
  return (
    Number.isFinite(from) && Number.isFinite(to) && from <= now.getTime() && now.getTime() <= to
  );
}

/** Valide le contenu de `/ca.crt` : un seul certificat, de CA, en cours de validité. */
export function parseCaPem(text: string, now: Date = new Date()): CaResult {
  if (text.length > MAX_CA_PEM_BYTES) return { ok: false, error: 'Certificat trop volumineux.' };
  const blocks = text.match(PEM_BLOCK) ?? [];
  if (blocks.length !== 1)
    return { ok: false, error: 'Réponse inattendue : certificat de la CA absent.' };
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(String(blocks[0]));
  } catch {
    return { ok: false, error: 'Certificat illisible.' };
  }
  if (!cert.ca)
    return { ok: false, error: 'Ce certificat n’est pas une autorité de certification.' };
  if (!inValidity(cert, now))
    return { ok: false, error: 'Certificat de la CA expiré ou pas encore valide.' };
  if (!cert.verify(cert.publicKey)) return { ok: false, error: 'Certificat de la CA invalide.' };
  const pem = cert.toString();
  return { ok: true, pem, fingerprint: fingerprintOf(cert) };
}

/** Normalise une empreinte saisie ou affichée pour comparaison. */
export function normalizeFingerprint(value: string): string {
  return value.replace(/[^0-9a-f]/gi, '').toUpperCase();
}

export function sameFingerprint(a: string, b: string): boolean {
  const x = normalizeFingerprint(a);
  return x.length === 64 && x === normalizeFingerprint(b);
}

/** Le certificat serveur présenté est-il émis par la CA épinglée, valide et au bon nom ? */
export function verifyServerCertificate(
  leafPem: string,
  caPem: string,
  hostname: string,
  now: Date = new Date(),
): boolean {
  try {
    const leaf = new X509Certificate(leafPem);
    const ca = new X509Certificate(caPem);
    if (!ca.ca || leaf.ca) return false;
    if (!leaf.checkIssued(ca) || !leaf.verify(ca.publicKey)) return false;
    if (!inValidity(leaf, now) || !inValidity(ca, now)) return false;
    return isIPv4(hostname)
      ? leaf.checkIP(hostname) !== undefined
      : leaf.checkHost(hostname, { subject: 'never' }) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Décision pour `setCertificateVerifyProc` : l'hôte épinglé est jugé uniquement sur la CA
 * épinglée (une CA du système ne suffit pas) ; tout autre hôte suit la vérification de Chromium.
 */
export function decideCertificate(
  hostname: string,
  leafPem: string,
  pin: PinnedCa | null,
  now: Date = new Date(),
): CertDecision {
  if (!pin || hostname.toLowerCase() !== pin.host) return CERT_DEFAULT;
  return verifyServerCertificate(leafPem, pin.caPem, pin.host, now) ? CERT_ACCEPT : CERT_REJECT;
}

/** Empreinte groupée par 4 octets pour la lecture à voix haute / comparaison visuelle. */
export function groupFingerprint(fingerprint: string): string[] {
  const hex = normalizeFingerprint(fingerprint);
  const pairs = hex.match(/../g) ?? [];
  const groups: string[] = [];
  for (let i = 0; i < pairs.length; i += 4) groups.push(pairs.slice(i, i + 4).join(':'));
  return groups;
}
