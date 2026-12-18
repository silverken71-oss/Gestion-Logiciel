export const APP_ID: string;
export function expectedAssetNames(version: string): Record<string, string>;
export function releaseNotes(changelog: string, version: string): string;
export function buildManifest(options: {
  version: string;
  dir: string;
  notes: string;
  date: string;
}): Promise<{
  format: number;
  application: string;
  version: string;
  date: string;
  notes: string;
  fichiers: Record<string, { nom: string; taille: number; sha256: string }>;
}>;
