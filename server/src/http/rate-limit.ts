/**
 * Limiteur de débit maison, en mémoire (mono-processus, §0 et §5.2/§5.6).
 * Fenêtres fixes par clé (IP, utilisateur…) ; plusieurs fenêtres peuvent être combinées
 * (ex. 10/min ET 100/h). Mémoire bornée : au-delà de `maxKeys`, les clés expirées puis les plus
 * anciennes sont oubliées. L'horloge est injectable (tests).
 */
import type { Clock } from '../types.js';

export interface RateWindow {
  limit: number;
  windowMs: number;
}

export interface RateDecision {
  allowed: boolean;
  /** Secondes avant nouvel essai (si refusé). */
  retryAfterSec: number;
}

interface Counter {
  start: number;
  count: number;
}

export class RateLimiter {
  readonly #windows: readonly RateWindow[];
  readonly #clock: Clock;
  readonly #maxKeys: number;
  readonly #counters = new Map<string, Counter[]>();

  constructor(windows: readonly RateWindow[], clock: Clock, maxKeys = 10_000) {
    if (windows.length === 0) throw new Error('RateLimiter : au moins une fenêtre');
    this.#windows = windows;
    this.#clock = clock;
    this.#maxKeys = maxKeys;
  }

  /** Comptabilise une tentative pour `key` et indique si elle est permise. */
  hit(key: string): RateDecision {
    const now = this.#clock.now().getTime();
    let counters = this.#counters.get(key);
    if (!counters) {
      this.#evict(now);
      counters = this.#windows.map(() => ({ start: now, count: 0 }));
      this.#counters.set(key, counters);
    }
    let retryAfterMs = 0;
    this.#windows.forEach((w, i) => {
      const c = counters[i]!;
      if (now - c.start >= w.windowMs) {
        c.start = now;
        c.count = 0;
      }
      c.count++;
      if (c.count > w.limit) retryAfterMs = Math.max(retryAfterMs, c.start + w.windowMs - now);
    });
    return {
      allowed: retryAfterMs === 0,
      retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  /** Oublie une clé (ex. après un succès). */
  reset(key: string): void {
    this.#counters.delete(key);
  }

  get size(): number {
    return this.#counters.size;
  }

  #evict(now: number): void {
    if (this.#counters.size < this.#maxKeys) return;
    const longest = Math.max(...this.#windows.map((w) => w.windowMs));
    for (const [key, counters] of this.#counters) {
      if (counters.every((c) => now - c.start >= longest)) this.#counters.delete(key);
    }
    // Toujours plein : on retire les plus anciennes (ordre d'insertion de la Map).
    for (const key of this.#counters.keys()) {
      if (this.#counters.size < this.#maxKeys) break;
      this.#counters.delete(key);
    }
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Limites par défaut (§5.2, §5.6). `null` désactive un limiteur (tests uniquement). */
export interface RateLimitConfig {
  /** Global par IP (défaut 300/min). */
  global: readonly RateWindow[] | null;
  /** Connexion / installation par IP (défaut 10/min et 100/h). */
  login: readonly RateWindow[] | null;
  /** Exports par utilisateur (défaut 10/min). */
  export: readonly RateWindow[] | null;
  /** Changement de mot de passe par utilisateur (défaut 5/min, 20/h). */
  passwordChange: readonly RateWindow[] | null;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  global: [{ limit: 300, windowMs: MINUTE }],
  login: [
    { limit: 10, windowMs: MINUTE },
    { limit: 100, windowMs: HOUR },
  ],
  export: [{ limit: 10, windowMs: MINUTE }],
  passwordChange: [
    { limit: 5, windowMs: MINUTE },
    { limit: 20, windowMs: HOUR },
  ],
};

export type RateLimiters = { [K in keyof RateLimitConfig]: RateLimiter | null };

export function createRateLimiters(config: RateLimitConfig, clock: Clock): RateLimiters {
  const make = (w: readonly RateWindow[] | null): RateLimiter | null =>
    w ? new RateLimiter(w, clock) : null;
  return {
    global: make(config.global),
    login: make(config.login),
    export: make(config.export),
    passwordChange: make(config.passwordChange),
  };
}
