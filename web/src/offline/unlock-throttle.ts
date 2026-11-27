/**
 * Limitation des tentatives de déverrouillage hors ligne (RT2-01) : délai croissant après
 * 3 échecs (5 s, 10 s, 20 s… plafonné à 5 min), effacement du cache après 10 échecs. Compteur
 * persistant (`localStorage`) pour survivre au rechargement de la page.
 *
 * Défense d'ergonomie côté client : la vraie protection contre une attaque par force brute sur
 * une copie du cache est le coût de PBKDF2 (600 000 itérations) et la robustesse du mot de passe.
 */
export const FREE_ATTEMPTS = 3;
export const BASE_DELAY_MS = 5_000;
export const MAX_DELAY_MS = 5 * 60_000;
export const MAX_FAILURES = 10;
const STORAGE_KEY = 'gs-offline-unlock';

export type ThrottleStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface State {
  failures: number;
  until: number;
}

/** Délai imposé après `failures` échecs consécutifs. */
export function delayAfter(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(BASE_DELAY_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_DELAY_MS);
}

function defaultStorage(): ThrottleStorage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

export class UnlockThrottle {
  private memory: State = { failures: 0, until: 0 };
  private readonly storage: ThrottleStorage | null;

  constructor(
    storage: ThrottleStorage | null = defaultStorage(),
    private readonly now: () => number = () => Date.now(),
  ) {
    this.storage = storage;
  }

  private read(): State {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return this.memory;
      const parsed = JSON.parse(raw) as Partial<State>;
      const failures = Number.isInteger(parsed.failures) ? Number(parsed.failures) : 0;
      const until = Number.isFinite(parsed.until) ? Number(parsed.until) : 0;
      return { failures: Math.max(0, failures), until: Math.max(0, until) };
    } catch {
      return this.memory;
    }
  }

  private write(state: State): void {
    this.memory = state;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Stockage indisponible : compteur en mémoire seulement.
    }
  }

  /** Attente restante avant la prochaine tentative (ms), 0 si autorisée. */
  waitMs(): number {
    return Math.max(0, this.read().until - this.now());
  }

  /** Enregistre un échec ; `wipe` : trop d'échecs, le cache doit être effacé. */
  recordFailure(): { waitMs: number; wipe: boolean } {
    const failures = this.read().failures + 1;
    if (failures >= MAX_FAILURES) {
      this.reset();
      return { waitMs: 0, wipe: true };
    }
    const waitMs = delayAfter(failures);
    this.write({ failures, until: this.now() + waitMs });
    return { waitMs, wipe: false };
  }

  reset(): void {
    this.memory = { failures: 0, until: 0 };
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
      // ignoré
    }
  }
}
