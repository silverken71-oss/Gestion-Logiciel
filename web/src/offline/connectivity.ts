/**
 * Détection de la connectivité (§7.1) : échec réseau d'un appel d'API ou `navigator.onLine=false`
 * → hors ligne ; sondage de `/api/v1/health` toutes les 30 s pour revenir en ligne.
 */
export type ConnectivityState = 'online' | 'offline';

export const PROBE_INTERVAL_MS = 30_000;
export const PROBE_TIMEOUT_MS = 5_000;

export type Probe = () => Promise<boolean>;

/** Sonde réelle : GET `/api/v1/health` avec délai de 5 s. */
export const healthProbe: Probe = async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch('/api/v1/health', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

type Listener = (state: ConnectivityState) => void;

export class ConnectivityMonitor {
  private current: ConnectivityState = 'online';
  private readonly listeners = new Set<Listener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private probing = false;

  constructor(
    private readonly probe: Probe = healthProbe,
    private readonly intervalMs: number = PROBE_INTERVAL_MS,
  ) {}

  get state(): ConnectivityState {
    return this.current;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Un appel d'API a échoué faute de réseau. */
  reportFailure(): void {
    this.set('offline');
    this.timer ??= setInterval(() => void this.check(), this.intervalMs);
  }

  /** Un appel d'API a abouti : le serveur est joignable. */
  reportSuccess(): void {
    this.set('online');
    this.stopProbing();
  }

  /** Sondage immédiat (retour du réseau signalé par le navigateur, intervalle). */
  async check(): Promise<void> {
    if (this.probing) return;
    this.probing = true;
    try {
      if (await this.probe()) this.reportSuccess();
      else this.reportFailure();
    } finally {
      this.probing = false;
    }
  }

  dispose(): void {
    this.stopProbing();
    this.listeners.clear();
  }

  private stopProbing(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private set(next: ConnectivityState): void {
    if (next === this.current) return;
    this.current = next;
    for (const fn of this.listeners) fn(next);
  }
}
