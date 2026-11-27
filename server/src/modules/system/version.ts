import { readFileSync } from 'node:fs';

let cached: string | undefined;

/** Version applicative : `GS_APP_VERSION` (binaire SEA) sinon `server/package.json`. */
export function appVersion(): string {
  if (cached) return cached;
  const fromEnv = process.env.GS_APP_VERSION;
  if (fromEnv && /^[0-9A-Za-z.+-]{1,40}$/.test(fromEnv)) return (cached = fromEnv);
  try {
    const pkg = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
    ) as { version?: unknown };
    if (typeof pkg.version === 'string') return (cached = pkg.version);
  } catch {
    /* binaire sans package.json */
  }
  return (cached = '0.0.0');
}
