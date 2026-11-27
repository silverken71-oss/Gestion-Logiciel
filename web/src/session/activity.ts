/**
 * Horodatage de la dernière activité serveur (toute réponse réussie d'une route authentifiée
 * prolonge la session côté serveur). Partagé entre onglets via `BroadcastChannel` pour ne pas
 * avertir à tort dans un onglet resté inactif pendant qu'un autre travaille.
 */
type Listener = (at: number) => void;

export class ActivityTracker {
  private last: number;
  private readonly listeners = new Set<Listener>();
  private readonly channel: BroadcastChannel | null;

  constructor(
    private readonly now: () => number = Date.now,
    channelName: string | null = 'gs-session-activity',
  ) {
    this.last = now();
    this.channel =
      channelName && typeof BroadcastChannel === 'function'
        ? new BroadcastChannel(channelName)
        : null;
    this.channel?.addEventListener('message', (e: MessageEvent<unknown>) => {
      if (typeof e.data === 'number' && Number.isFinite(e.data) && e.data > this.last) {
        this.update(Math.min(e.data, this.now()));
      }
    });
  }

  get lastActivity(): number {
    return this.last;
  }

  /** Activité locale : enregistrée et diffusée aux autres onglets. */
  touch(): void {
    const at = this.now();
    this.update(at);
    this.channel?.postMessage(at);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private update(at: number): void {
    this.last = at;
    for (const fn of this.listeners) fn(at);
  }
}
