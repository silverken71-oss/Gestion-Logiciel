/**
 * Vérification des signatures OpenSSH « SSHSIG » (ADR 0081, logique pure, testée avec des
 * signatures produites par `ssh-keygen -Y sign`). Format : PROTOCOL.sshsig d'OpenSSH.
 *
 *   blob signé (armure « SSH SIGNATURE », base64) :
 *     byte[6] "SSHSIG" | uint32 version (1) | string clé publique | string namespace |
 *     string reserved | string hash_algorithm | string signature
 *   données réellement signées (Ed25519, sans préhachage) :
 *     byte[6] "SSHSIG" | string namespace | string reserved | string hash_algorithm |
 *     string H(message)
 *
 * Seules les clés Ed25519 et le hachage SHA-512 (défaut de ssh-keygen) sont acceptés. La clé
 * publique contenue dans la signature doit être OCTET POUR OCTET celle embarquée dans
 * l'application ; le namespace doit être exact (séparation des usages de la clé).
 */
import { createHash, createPublicKey, verify } from 'node:crypto';

const MAGIC = Buffer.from('SSHSIG', 'ascii');
const KEY_TYPE = 'ssh-ed25519';
const HASH_ALG = 'sha512';
/** En-tête DER SubjectPublicKeyInfo d'une clé Ed25519 (RFC 8410) ; suivi des 32 octets. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_ARMORED_BYTES = 8 * 1024;

export class SshSigError extends Error {}

/** Lecteur du format « wire » SSH (RFC 4251) : uint32 gros-boutiste et chaînes préfixées. */
class Reader {
  private offset = 0;
  constructor(private readonly buf: Buffer) {}

  bytes(n: number): Buffer {
    if (n < 0 || this.offset + n > this.buf.length) throw new SshSigError('données tronquées');
    const out = this.buf.subarray(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }

  uint32(): number {
    return this.bytes(4).readUInt32BE(0);
  }

  string(): Buffer {
    return this.bytes(this.uint32());
  }

  end(): void {
    if (this.offset !== this.buf.length) throw new SshSigError('octets en trop');
  }
}

function sshString(data: Buffer | string): Buffer {
  const body = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length, 0);
  return Buffer.concat([len, body]);
}

function strictBase64(text: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new SshSigError('base64 invalide');
  }
  return Buffer.from(text, 'base64');
}

/** Clé Ed25519 au format « wire » : string "ssh-ed25519" | string clé (32 octets). */
function parseKeyBlob(blob: Buffer): Buffer {
  const r = new Reader(blob);
  if (r.string().toString('latin1') !== KEY_TYPE) throw new SshSigError('type de clé non accepté');
  const key = r.string();
  r.end();
  if (key.length !== 32) throw new SshSigError('clé Ed25519 invalide');
  return Buffer.from(key);
}

export interface SshPublicKey {
  /** Blob « wire » complet (comparé à celui de la signature). */
  blob: Buffer;
  /** Clé brute (32 octets). */
  raw: Buffer;
}

/**
 * Lit une ligne de clé publique OpenSSH (`ssh-ed25519 AAAA… commentaire`). Le type annoncé et
 * celui du blob doivent concorder.
 */
export function parseSshPublicKey(line: string): SshPublicKey {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 2 || parts[0] !== KEY_TYPE) throw new SshSigError('clé ssh-ed25519 attendue');
  const blob = strictBase64(parts[1]!);
  return { blob, raw: parseKeyBlob(blob) };
}

/**
 * Clé publique de mise à jour embarquée : contenu du fichier `cle-mise-a-jour.pub` sans les
 * lignes vides ni les commentaires (`#`). Chaîne vide → `null` (recherche désactivée) ; plus
 * d'une clé ou clé illisible → erreur (refus de construire).
 */
export function embeddedKeyLine(fileContent: string): string | null {
  const lines = fileContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
  if (lines.length === 0) return null;
  if (lines.length > 1) throw new SshSigError('une seule clé publique attendue');
  parseSshPublicKey(lines[0]!);
  return lines[0]!;
}

interface ParsedSignature {
  publicKey: Buffer;
  namespace: string;
  reserved: Buffer;
  hashAlg: string;
  signature: Buffer;
}

function dearmor(armored: string): Buffer {
  if (armored.length > MAX_ARMORED_BYTES) throw new SshSigError('signature trop volumineuse');
  const m =
    /^\s*-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END SSH SIGNATURE-----\s*$/.exec(
      armored,
    );
  if (!m) throw new SshSigError('armure SSH SIGNATURE attendue');
  return strictBase64(m[1]!.replace(/[\r\n]/g, ''));
}

function parseSignature(armored: string): ParsedSignature {
  const r = new Reader(dearmor(armored));
  if (!r.bytes(6).equals(MAGIC)) throw new SshSigError('préambule SSHSIG absent');
  if (r.uint32() !== 1) throw new SshSigError('version SSHSIG non prise en charge');
  const publicKey = Buffer.from(r.string());
  const namespace = r.string().toString('utf8');
  const reserved = Buffer.from(r.string());
  const hashAlg = r.string().toString('latin1');
  const sigBlob = r.string();
  r.end();
  const s = new Reader(sigBlob);
  if (s.string().toString('latin1') !== KEY_TYPE) throw new SshSigError('type de signature');
  const signature = Buffer.from(s.string());
  s.end();
  if (signature.length !== 64) throw new SshSigError('signature Ed25519 invalide');
  return { publicKey, namespace, reserved, hashAlg, signature };
}

/**
 * Vérifie `armored` (contenu d'un fichier `.sig` de `ssh-keygen -Y sign`) pour `message`.
 * Lève `SshSigError` avec la raison du refus ; ne renvoie rien en cas de succès.
 */
export function verifySshSig(
  message: Uint8Array,
  armored: string,
  trusted: SshPublicKey,
  namespace: string,
): void {
  const sig = parseSignature(armored);
  if (!sig.publicKey.equals(trusted.blob)) throw new SshSigError('signée par une autre clé');
  if (sig.namespace !== namespace) throw new SshSigError('namespace inattendu');
  if (sig.reserved.length !== 0) throw new SshSigError('champ réservé non vide');
  if (sig.hashAlg !== HASH_ALG) throw new SshSigError('algorithme de hachage non accepté');
  const digest = createHash(HASH_ALG).update(message).digest();
  const signed = Buffer.concat([
    MAGIC,
    sshString(sig.namespace),
    sshString(sig.reserved),
    sshString(sig.hashAlg),
    sshString(digest),
  ]);
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, trusted.raw]),
    format: 'der',
    type: 'spki',
  });
  if (!verify(null, signed, key, sig.signature)) throw new SshSigError('signature invalide');
}
