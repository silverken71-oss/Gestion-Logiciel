/**
 * Migration depuis la version 0.1.x (logique pure, testée) : le serveur y est installé comme
 * service système (WinSW, LaunchDaemon, systemd) avec ses données dans le dossier système.
 * L'application ne lance pas un second serveur sur ce PC : elle propose de s'y connecter comme
 * un poste secondaire d'adresse `127.0.0.1`, avec la MÊME vérification (code saisi, CA épinglée,
 * RT3-02). Le marqueur n'est qu'une suggestion d'affichage, jamais une preuve : seuls des fichiers
 * réservés aux administrateurs sont retenus (pas `C:\ProgramData\GestionStock`, créable par tout
 * utilisateur Windows).
 */
import { join } from 'node:path';

export function legacyServiceMarkers(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  if (platform === 'win32') {
    return [
      join(env.ProgramFiles ?? 'C:\\Program Files', 'GestionStock', 'GestionStockService.exe'),
    ];
  }
  if (platform === 'darwin') {
    return [
      '/Library/LaunchDaemons/fr.gestion-stock.plist',
      '/usr/local/gestion-stock/gestion-stock',
    ];
  }
  return ['/etc/systemd/system/gestion-stock.service', '/opt/gestion-stock/gestion-stock'];
}

export function detectLegacyService(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): boolean {
  return legacyServiceMarkers(platform, env).some((p) => exists(p));
}
