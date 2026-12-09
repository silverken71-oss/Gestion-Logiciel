import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPT = readFileSync(
  fileURLToPath(new URL('../../../packaging/macos/scripts/postinstall', import.meta.url)),
  'utf8',
);

/** RT2-05 : le jeton d'installation ne doit jamais aboutir dans un journal lisible par d'autres. */
describe('postinstall macOS', () => {
  it('n’écrit jamais le jeton dans un fichier', () => {
    const writes = SCRIPT.split('\n').filter((l) => /\$\{?token\}?/.test(l) && />/.test(l));
    expect(writes.filter((l) => !/>\s*\/dev\/null/.test(l))).toEqual([]);
  });

  it('protège le journal du service (0600, compte de service, pas le groupe wheel)', () => {
    expect(SCRIPT).toContain('chmod 600 "${LOG}"');
    expect(SCRIPT).toContain('chown "${SERVICE_USER}:${gid}" "${LOG}"');
    expect(SCRIPT).not.toMatch(/chown "\$\{SERVICE_USER\}:wheel" "\$\{LOG\}"/);
  });

  it('documente la relecture par `print-setup-token`', () => {
    expect(SCRIPT).toContain('print-setup-token');
  });

  it('choisit un identifiant libre comme UID ET comme GID (régression 0.1.1 : GID de _guest)', () => {
    expect(SCRIPT).toMatch(/dscl \. -list \/Groups PrimaryGroupID/);
    expect(SCRIPT).toMatch(/seq 300 499/);
    expect(SCRIPT).toContain('dscl . -create "/Users/${SERVICE_USER}" PrimaryGroupID "${gid}"');
  });

  it('vérifie que le compte de service possède son dossier de données', () => {
    expect(SCRIPT).toContain('chown -R "${SERVICE_USER}:${gid}" "${DATA_DIR}"');
    expect(SCRIPT).toMatch(/stat -f%Su "\$\{DATA_DIR\}"/);
  });
});
