/**
 * Format de sauvegarde `.gsbak` (§5.12).
 *
 *   "GSBAK1" | u32 BE longueur d'en-tête | en-tête JSON (UTF-8) | enregistrements chiffrés…
 *
 * En-tête (en clair, authentifié) : version, date, version applicative, nom du cabinet, version de
 * schéma, empreinte de la clé publique, clé publique ÉPHÉMÈRE X25519, clé privée destinataire
 * ENVELOPPÉE (déchiffrable avec le seul code de récupération), taille de bloc.
 *
 * Charge utile : blocs AES-256-GCM (`u32 BE longueur | chiffré | étiquette 16 o`) sur la clé
 * HKDF-SHA256(ECDH(éphémère, destinataire)). Chaque bloc a son nonce (compteur 64 bits + drapeau
 * « dernier bloc ») et pour AAD le SHA-256 de l'en-tête + le drapeau : réordonnancement, troncature,
 * suppression et altération de l'en-tête sont donc détectés. Le texte clair est une suite
 * d'entrées `manifest.json`, `stock.db`, `master.key` (`u8 longueur nom | nom | u64 taille | données`)
 * terminée par un octet nul. Aucune compression : pas de « bombe de décompression » possible ;
 * les tailles déclarées sont bornées et vérifiées octet par octet.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
} from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readSync, fstatSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseWrappedPrivateKey,
  x25519PrivateKey,
  x25519PublicKey,
  type WrappedPrivateKey,
} from './recovery-code.js';

export const GSBAK_MAGIC = Buffer.from('GSBAK1', 'ascii');
export const CHUNK_SIZE = 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const TAG_BYTES = 16;
const HKDF_SALT = Buffer.from('gestion-stock/gsbak/v1', 'utf8');

export const ENTRY_NAMES = ['manifest.json', 'stock.db', 'master.key'] as const;
export type EntryName = (typeof ENTRY_NAMES)[number];

/** Tailles maximales des entrées (octets) ; `stock.db` est paramétrable. */
export interface EntryLimits {
  'manifest.json': number;
  'stock.db': number;
  'master.key': number;
}
export const DEFAULT_LIMITS: EntryLimits = {
  'manifest.json': 64 * 1024,
  'stock.db': 4 * 1024 * 1024 * 1024,
  'master.key': 32,
};

export class BackupFormatError extends Error {
  constructor(message = 'Fichier de sauvegarde invalide ou altéré') {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export interface BackupHeader {
  v: 1;
  createdAt: string;
  appVersion: string;
  cabinetName: string;
  schemaVersion: number;
  keyFingerprint: string;
  ephemeralPublicKey: string;
  wrappedPrivateKey: WrappedPrivateKey;
  chunkSize: number;
}

export type HeaderInput = Omit<BackupHeader, 'v' | 'ephemeralPublicKey' | 'chunkSize'>;

export type BackupEntry = { name: EntryName } & ({ data: Buffer } | { path: string });

function payloadKey(shared: Buffer, ephemeralPub: Buffer, recipientPub: Buffer): Buffer {
  const info = Buffer.concat([Buffer.from('payload', 'ascii'), ephemeralPub, recipientPub]);
  return Buffer.from(hkdfSync('sha256', shared, HKDF_SALT, info, 32));
}

function chunkNonce(counter: number, final: boolean): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 0);
  nonce[11] = final ? 1 : 0;
  return nonce;
}

function chunkAad(headerHash: Buffer, final: boolean): Buffer {
  return Buffer.concat([headerHash, Buffer.from([final ? 1 : 0])]);
}

/** Écrit un fichier `.gsbak` (synchrone, fsync avant fermeture). */
export function encryptBackup(options: {
  outPath: string;
  header: HeaderInput;
  recipientPublicKey: string;
  entries: readonly BackupEntry[];
}): void {
  const recipientPub = Buffer.from(options.recipientPublicKey, 'base64url');
  const eph = generateKeyPairSync('x25519');
  const ephPub = Buffer.from(eph.publicKey.export({ format: 'jwk' }).x!, 'base64url');
  const shared = diffieHellman({
    privateKey: eph.privateKey,
    publicKey: x25519PublicKey(recipientPub),
  });
  const key = payloadKey(shared, ephPub, recipientPub);

  const header: BackupHeader = {
    v: 1,
    ...options.header,
    ephemeralPublicKey: ephPub.toString('base64url'),
    chunkSize: CHUNK_SIZE,
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  if (headerBytes.length > MAX_HEADER_BYTES) throw new Error('En-tête de sauvegarde trop grand');
  const headerHash = createHash('sha256').update(headerBytes).digest();

  const fd = openSync(options.outPath, 'wx', 0o600);
  try {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(headerBytes.length);
    writeSync(fd, GSBAK_MAGIC);
    writeSync(fd, lenBuf);
    writeSync(fd, headerBytes);

    let pending = Buffer.alloc(0);
    let counter = 0;
    const emit = (plain: Buffer, final: boolean): void => {
      const cipher = createCipheriv('aes-256-gcm', key, chunkNonce(counter++, final), {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(chunkAad(headerHash, final));
      const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
      const len = Buffer.alloc(4);
      len.writeUInt32BE(ct.length);
      writeSync(fd, len);
      writeSync(fd, ct);
      writeSync(fd, cipher.getAuthTag());
    };
    // On garde toujours ≥ 1 octet en attente : le dernier bloc est émis avec le drapeau « final ».
    const push = (buf: Buffer): void => {
      pending = pending.length === 0 ? Buffer.from(buf) : Buffer.concat([pending, buf]);
      while (pending.length > CHUNK_SIZE) {
        emit(pending.subarray(0, CHUNK_SIZE), false);
        pending = pending.subarray(CHUNK_SIZE);
      }
    };

    for (const entry of options.entries) {
      const name = Buffer.from(entry.name, 'ascii');
      const size = 'data' in entry ? entry.data.length : sizeOf(entry.path);
      const head = Buffer.alloc(1 + name.length + 8);
      head[0] = name.length;
      name.copy(head, 1);
      head.writeBigUInt64BE(BigInt(size), 1 + name.length);
      push(head);
      if ('data' in entry) push(entry.data);
      else streamFile(entry.path, size, push);
    }
    push(Buffer.from([0]));
    emit(pending, true);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function sizeOf(path: string): number {
  const fd = openSync(path, 'r');
  try {
    return fstatSync(fd).size;
  } finally {
    closeSync(fd);
  }
}

function streamFile(path: string, expected: number, push: (b: Buffer) => void): void {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK_SIZE);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      push(Buffer.from(buf.subarray(0, n)));
    }
    if (total !== expected) throw new Error('Fichier modifié pendant la sauvegarde');
  } finally {
    closeSync(fd);
  }
}

export interface ParsedHeader {
  header: BackupHeader;
  headerHash: Buffer;
  /** Décalage du premier bloc chiffré. */
  dataOffset: number;
}

function readExact(fd: number, length: number, position: number): Buffer {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = readSync(fd, buf, done, length - done, position + done);
    if (n === 0) throw new BackupFormatError();
    done += n;
  }
  return buf;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

/** Lit et valide l'en-tête (non authentifié tant que le premier bloc n'est pas déchiffré). */
export function readBackupHeader(path: string): ParsedHeader {
  const fd = openSync(path, 'r');
  try {
    const magic = readExact(fd, GSBAK_MAGIC.length + 4, 0);
    if (!magic.subarray(0, GSBAK_MAGIC.length).equals(GSBAK_MAGIC)) throw new BackupFormatError();
    const len = magic.readUInt32BE(GSBAK_MAGIC.length);
    if (len < 2 || len > MAX_HEADER_BYTES) throw new BackupFormatError();
    const headerBytes = readExact(fd, len, magic.length);
    let raw: unknown;
    try {
      raw = JSON.parse(headerBytes.toString('utf8'));
    } catch {
      throw new BackupFormatError();
    }
    const h = raw as Partial<BackupHeader> | null;
    if (
      !h ||
      typeof h !== 'object' ||
      h.v !== 1 ||
      typeof h.createdAt !== 'string' ||
      typeof h.appVersion !== 'string' ||
      h.appVersion.length > 40 ||
      typeof h.cabinetName !== 'string' ||
      h.cabinetName.length > 200 ||
      !Number.isInteger(h.schemaVersion) ||
      typeof h.keyFingerprint !== 'string' ||
      typeof h.ephemeralPublicKey !== 'string' ||
      !B64URL.test(h.ephemeralPublicKey) ||
      Buffer.from(h.ephemeralPublicKey, 'base64url').length !== 32 ||
      h.chunkSize !== CHUNK_SIZE
    ) {
      throw new BackupFormatError();
    }
    try {
      parseWrappedPrivateKey(h.wrappedPrivateKey);
    } catch {
      throw new BackupFormatError();
    }
    return {
      header: h as BackupHeader,
      headerHash: createHash('sha256').update(headerBytes).digest(),
      dataOffset: magic.length + len,
    };
  } finally {
    closeSync(fd);
  }
}

/** Analyseur incrémental de la suite d'entrées ; écrit directement dans `outDir`. */
class EntryDemux {
  readonly seen = new Set<EntryName>();
  done = false;
  #state: 'nameLen' | 'name' | 'size' | 'data' | 'end' = 'nameLen';
  #buf = Buffer.alloc(0);
  #need = 1;
  #name: EntryName | null = null;
  #remaining = 0;
  #fd: number | null = null;

  constructor(
    private readonly outDir: string,
    private readonly limits: EntryLimits,
  ) {}

  push(chunk: Buffer): void {
    let data = chunk;
    while (data.length > 0) {
      if (this.#state === 'end') throw new BackupFormatError();
      if (this.#state === 'data') {
        const n = Math.min(this.#remaining, data.length);
        writeSync(this.#fd!, data, 0, n);
        this.#remaining -= n;
        data = data.subarray(n);
        if (this.#remaining === 0) {
          closeSync(this.#fd!);
          this.#fd = null;
          this.#state = 'nameLen';
          this.#need = 1;
        }
        continue;
      }
      const take = Math.min(this.#need - this.#buf.length, data.length);
      this.#buf = Buffer.concat([this.#buf, data.subarray(0, take)]);
      data = data.subarray(take);
      if (this.#buf.length < this.#need) continue;
      const field = this.#buf;
      this.#buf = Buffer.alloc(0);
      this.#advance(field);
    }
  }

  #advance(field: Buffer): void {
    switch (this.#state) {
      case 'nameLen': {
        const len = field[0]!;
        if (len === 0) {
          this.#state = 'end';
          this.done = true;
        } else if (len > 32) throw new BackupFormatError();
        else {
          this.#state = 'name';
          this.#need = len;
        }
        break;
      }
      case 'name': {
        const name = field.toString('ascii') as EntryName;
        if (!(ENTRY_NAMES as readonly string[]).includes(name) || this.seen.has(name)) {
          throw new BackupFormatError();
        }
        this.#name = name;
        this.#state = 'size';
        this.#need = 8;
        break;
      }
      case 'size': {
        const size = field.readBigUInt64BE(0);
        const name = this.#name!;
        if (size > BigInt(this.limits[name])) throw new BackupFormatError('Entrée trop grande');
        if (name === 'master.key' && size !== 32n) throw new BackupFormatError();
        this.seen.add(name);
        this.#remaining = Number(size);
        // Noms issus d'une liste blanche : jamais de chemin fourni par le fichier.
        this.#fd = openSync(join(this.outDir, name), 'wx', 0o600);
        if (this.#remaining === 0) {
          closeSync(this.#fd);
          this.#fd = null;
          this.#state = 'nameLen';
          this.#need = 1;
        } else {
          this.#state = 'data';
        }
        break;
      }
      default:
        throw new BackupFormatError();
    }
  }

  abort(): void {
    if (this.#fd !== null) closeSync(this.#fd);
    this.#fd = null;
  }
}

/**
 * Déchiffre un `.gsbak` vers `outDir` (créé, droits 0700). La clé privée brute vient de
 * `unwrapPrivateKey`. Toute anomalie lève `BackupFormatError` (le contenu partiel doit être
 * supprimé par l'appelant).
 */
export function decryptBackup(options: {
  path: string;
  privateKey: Uint8Array;
  outDir: string;
  limits?: Partial<EntryLimits>;
}): { header: BackupHeader; entries: EntryName[] } {
  const parsed = readBackupHeader(options.path);
  const limits: EntryLimits = { ...DEFAULT_LIMITS, ...options.limits };
  mkdirSync(options.outDir, { recursive: true, mode: 0o700 });

  const privKey = x25519PrivateKey(options.privateKey);
  const recipientPub = Buffer.from(
    createPublicKey(privKey).export({ format: 'jwk' }).x!,
    'base64url',
  );
  const ephPub = Buffer.from(parsed.header.ephemeralPublicKey, 'base64url');
  const key = payloadKey(
    diffieHellman({ privateKey: privKey, publicKey: x25519PublicKey(ephPub) }),
    ephPub,
    recipientPub,
  );

  const demux = new EntryDemux(options.outDir, limits);
  const fd = openSync(options.path, 'r');
  try {
    const fileSize = fstatSync(fd).size;
    let pos = parsed.dataOffset;
    let counter = 0;
    let finalSeen = false;
    while (pos < fileSize) {
      const len = readExact(fd, 4, pos).readUInt32BE(0);
      if (len > CHUNK_SIZE) throw new BackupFormatError();
      const end = pos + 4 + len + TAG_BYTES;
      if (end > fileSize) throw new BackupFormatError();
      const body = readExact(fd, len + TAG_BYTES, pos + 4);
      const final = end === fileSize;
      const decipher = createDecipheriv('aes-256-gcm', key, chunkNonce(counter++, final), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(chunkAad(parsed.headerHash, final));
      decipher.setAuthTag(body.subarray(len));
      let plain: Buffer;
      try {
        plain = Buffer.concat([decipher.update(body.subarray(0, len)), decipher.final()]);
      } catch {
        throw new BackupFormatError();
      }
      demux.push(plain);
      pos = end;
      finalSeen = final;
    }
    if (!finalSeen || !demux.done) throw new BackupFormatError();
    for (const name of ENTRY_NAMES) if (!demux.seen.has(name)) throw new BackupFormatError();
  } catch (err) {
    demux.abort();
    if (err instanceof BackupFormatError) throw err;
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new BackupFormatError();
    throw new BackupFormatError();
  } finally {
    closeSync(fd);
  }
  return { header: parsed.header, entries: [...demux.seen] };
}
