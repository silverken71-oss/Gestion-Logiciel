import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BackupFormatError,
  CHUNK_SIZE,
  decryptBackup,
  encryptBackup,
  GSBAK_MAGIC,
  readBackupHeader,
  type HeaderInput,
} from '../../src/crypto/backup-crypto.js';
import {
  createRecoveryMaterial,
  normalizeRecoveryCode,
  parseWrappedPrivateKey,
  RecoveryCodeError,
  unwrapPrivateKey,
  type RecoveryMaterial,
} from '../../src/crypto/recovery-code.js';
import { buildRecoverySheet } from '../../src/modules/backup/recovery-sheet.js';

const dirs: string[] = [];
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'gs-gsbak-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

let material: RecoveryMaterial;
beforeAll(async () => {
  material = await createRecoveryMaterial({ costLog2: 10 });
});

describe('code de récupération', () => {
  it('a le format XXXXX-XXXXX-XXXXX-XXXXX-XXXXX (base32)', () => {
    expect(material.recoveryCode).toMatch(/^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/);
    expect(material.fingerprint).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  });

  it('déverrouille la clé privée, saisie tolérante (minuscules, sans tirets)', async () => {
    const a = await unwrapPrivateKey(material.wrappedPrivateKey, material.recoveryCode);
    const b = await unwrapPrivateKey(
      material.wrappedPrivateKey,
      material.recoveryCode.replace(/-/g, '').toLowerCase(),
    );
    expect(a).toHaveLength(32);
    expect(b.equals(a)).toBe(true);
  });

  it('refuse un mauvais code', async () => {
    const wrong = material.recoveryCode.startsWith('A')
      ? `B${material.recoveryCode.slice(1)}`
      : `A${material.recoveryCode.slice(1)}`;
    await expect(unwrapPrivateKey(material.wrappedPrivateKey, wrong)).rejects.toBeInstanceOf(
      RecoveryCodeError,
    );
    await expect(unwrapPrivateKey(material.wrappedPrivateKey, 'trop-court')).rejects.toBeInstanceOf(
      RecoveryCodeError,
    );
  });

  it('refuse une clé enveloppée altérée ou un coût scrypt hors bornes (anti-DoS)', async () => {
    const tampered = {
      ...material.wrappedPrivateKey,
      ct: Buffer.alloc(32, 1).toString('base64url'),
    };
    await expect(unwrapPrivateKey(tampered, material.recoveryCode)).rejects.toBeInstanceOf(
      RecoveryCodeError,
    );
    expect(() => parseWrappedPrivateKey({ ...material.wrappedPrivateKey, n: 30 })).toThrow(
      RecoveryCodeError,
    );
    expect(() => parseWrappedPrivateKey(null)).toThrow(RecoveryCodeError);
  });

  it('normalise et valide la saisie', () => {
    expect(normalizeRecoveryCode(' abcde-fghij-klmno-pqrst-uvwxy ')).toBe(
      'ABCDEFGHIJKLMNOPQRSTUVWXY',
    );
    expect(normalizeRecoveryCode('ABCDE-FGHIJ-KLMNO-PQRST-UVWX1')).toBeNull();
  });

  it('fournit les données de la fiche de secours', () => {
    const sheet = buildRecoverySheet({
      recoveryCode: material.recoveryCode,
      cabinetName: 'Cabinet du Parc',
      generatedAt: new Date('2026-11-27T08:00:00.000Z'),
      fingerprint: material.fingerprint,
    });
    expect(sheet.groups).toEqual(material.recoveryCode.split('-'));
    expect(sheet.generatedAt).toBe('27/11/2026 09:00');
    expect(sheet.keyFingerprint).toBe(material.fingerprint);
    expect(sheet.instructions.length).toBeGreaterThan(0);
  });
});

describe('format .gsbak', () => {
  const header = (): HeaderInput => ({
    createdAt: '2026-11-27T08:00:00.000Z',
    appVersion: '0.1.0',
    cabinetName: 'Cabinet du Parc',
    schemaVersion: 2,
    keyFingerprint: material.fingerprint,
    wrappedPrivateKey: material.wrappedPrivateKey,
  });

  /** Fichier de test sur plusieurs blocs (base > 1 Mio). */
  function makeBackup(): { file: string; db: Buffer; master: Buffer } {
    const dir = tempDir();
    const db = randomBytes(CHUNK_SIZE * 2 + 123);
    const dbFile = join(dir, 'source.db');
    writeFileSync(dbFile, db);
    const master = randomBytes(32);
    const file = join(dir, 'test.gsbak');
    encryptBackup({
      outPath: file,
      header: header(),
      recipientPublicKey: material.publicKey,
      entries: [
        { name: 'manifest.json', data: Buffer.from('{"format":1}') },
        { name: 'stock.db', path: dbFile },
        { name: 'master.key', data: master },
      ],
    });
    return { file, db, master };
  }

  async function privateKey(): Promise<Buffer> {
    return unwrapPrivateKey(material.wrappedPrivateKey, material.recoveryCode);
  }

  let readyKey: Buffer;
  beforeAll(async () => {
    readyKey = await privateKey();
  });
  function decryptBackupSync(file: string, key: Buffer): void {
    decryptBackup({ path: file, privateKey: key, outDir: join(tempDir(), 'out') });
  }

  it('aller-retour : en-tête lisible, contenu restitué à l’identique', async () => {
    const { file, db, master } = makeBackup();
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 6).equals(GSBAK_MAGIC)).toBe(true);
    // Le contenu n'apparaît pas en clair.
    expect(bytes.includes(db.subarray(0, 64))).toBe(false);
    expect(bytes.includes(master)).toBe(false);

    const parsed = readBackupHeader(file);
    expect(parsed.header.cabinetName).toBe('Cabinet du Parc');
    const out = join(tempDir(), 'out');
    decryptBackup({ path: file, privateKey: await privateKey(), outDir: out });
    expect(readFileSync(join(out, 'stock.db')).equals(db)).toBe(true);
    expect(readFileSync(join(out, 'master.key')).equals(master)).toBe(true);
    expect(readdirSync(out).sort()).toEqual(['manifest.json', 'master.key', 'stock.db']);
  });

  it('détecte l’altération de la charge chiffrée', () => {
    const { file } = makeBackup();
    const bytes = readFileSync(file);
    bytes[bytes.length - 100]! ^= 0x01;
    writeFileSync(file, bytes);
    expect(() => decryptBackupSync(file, readyKey)).toThrow(BackupFormatError);
  });

  it('détecte l’altération de l’en-tête (authentifié par chaque bloc)', () => {
    const { file } = makeBackup();
    const text = readFileSync(file);
    const idx = text.indexOf(Buffer.from('Cabinet du Parc'));
    text[idx] = 'K'.charCodeAt(0);
    writeFileSync(file, text);
    expect(() => decryptBackupSync(file, readyKey)).toThrow(BackupFormatError);
  });

  it('détecte la troncature (dernier bloc supprimé) et l’ajout de données', () => {
    const { file } = makeBackup();
    const bytes = readFileSync(file);
    const { dataOffset } = readBackupHeader(file);
    // Garde les deux premiers blocs complets (1 Mio chacun) : le « dernier » n'est plus marqué final.
    const firstTwo = dataOffset + 2 * (4 + CHUNK_SIZE + 16);
    writeFileSync(file, bytes.subarray(0, firstTwo));
    expect(() => decryptBackupSync(file, readyKey)).toThrow(BackupFormatError);

    writeFileSync(file, Buffer.concat([bytes, Buffer.from([0, 0, 0, 0])]));
    expect(() => decryptBackupSync(file, readyKey)).toThrow(BackupFormatError);
  });

  it('détecte l’inversion de deux blocs', () => {
    const { file } = makeBackup();
    const bytes = readFileSync(file);
    const { dataOffset } = readBackupHeader(file);
    const size = 4 + CHUNK_SIZE + 16;
    const a = bytes.subarray(dataOffset, dataOffset + size);
    const b = bytes.subarray(dataOffset + size, dataOffset + 2 * size);
    const swapped = Buffer.concat([
      bytes.subarray(0, dataOffset),
      b,
      a,
      bytes.subarray(dataOffset + 2 * size),
    ]);
    writeFileSync(file, swapped);
    expect(() => decryptBackupSync(file, readyKey)).toThrow(BackupFormatError);
  });

  it('refuse un fichier d’une autre clé ou sans en-tête valide', async () => {
    const { file } = makeBackup();
    const other = await createRecoveryMaterial({ costLog2: 10 });
    const otherKey = await unwrapPrivateKey(other.wrappedPrivateKey, other.recoveryCode);
    expect(() => decryptBackupSync(file, otherKey)).toThrow(BackupFormatError);

    const junk = join(tempDir(), 'junk.gsbak');
    writeFileSync(junk, 'ceci n’est pas une sauvegarde');
    expect(() => readBackupHeader(junk)).toThrow(BackupFormatError);
  });

  it('borne la taille des entrées (limites de « décompression »)', () => {
    const { file } = makeBackup();
    expect(() =>
      decryptBackup({
        path: file,
        privateKey: readyKey,
        outDir: join(tempDir(), 'out'),
        limits: { 'stock.db': 1024 },
      }),
    ).toThrow(BackupFormatError);
  });
});
