/** Lecture / écriture de la configuration (JSON, droits 0600, écriture atomique). */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, parseDesktopConfig, type DesktopConfig } from './config.js';

export function loadConfig(dir: string): DesktopConfig | null {
  try {
    return parseDesktopConfig(JSON.parse(readFileSync(join(dir, CONFIG_FILE), 'utf8')));
  } catch {
    return null;
  }
}

export function saveConfig(dir: string, config: DesktopConfig): void {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, CONFIG_FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

export function deleteConfig(dir: string): void {
  rmSync(join(dir, CONFIG_FILE), { force: true });
}
