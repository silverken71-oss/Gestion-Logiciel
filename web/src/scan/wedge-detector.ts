/**
 * Détection d'une douchette « keyboard wedge » : frappe rapide (< 35 ms entre caractères)
 * terminée par Entrée. Logique pure (sans DOM) pour être testable ; le hook l'alimente.
 */

/** Délai maximal entre deux caractères d'une douchette (§ Scan). */
export const WEDGE_MAX_GAP_MS = 35;
/** Longueur minimale d'une lecture (évite de prendre « 1 + Entrée » pour un scan). */
export const WEDGE_MIN_LENGTH = 4;
/** Séparateur GS émis par une douchette en Ctrl+] (FNC1). */
export const GS = '\x1D';

export interface WedgeKey {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** Horloge monotone en ms (`event.timeStamp`). */
  time: number;
}

export type WedgeOutcome =
  | { type: 'none' }
  /** Caractère retenu dans la rafale en cours. */
  | { type: 'buffering' }
  | { type: 'scan'; raw: string };

/** Caractère effectif d'une touche, ou `null` si elle ne produit pas de texte. */
export function keyToChar(k: WedgeKey): string | null {
  if (k.key === '\x1D' || (k.ctrlKey === true && k.key === ']')) return GS;
  if (k.ctrlKey === true || k.altKey === true || k.metaKey === true) return null;
  return k.key.length === 1 ? k.key : null;
}

export class WedgeDetector {
  private buffer = '';
  private last = 0;

  constructor(
    private readonly maxGapMs = WEDGE_MAX_GAP_MS,
    private readonly minLength = WEDGE_MIN_LENGTH,
  ) {}

  reset(): void {
    this.buffer = '';
    this.last = 0;
  }

  push(k: WedgeKey): WedgeOutcome {
    if (k.key === 'Shift' || k.key === 'Control' || k.key === 'Alt' || k.key === 'CapsLock') {
      return { type: 'none' };
    }
    if (this.buffer !== '' && k.time - this.last > this.maxGapMs) this.reset();

    if (k.key === 'Enter' || k.key === 'Tab') {
      const raw = this.buffer;
      this.reset();
      if (k.key === 'Enter' && raw.length >= this.minLength) return { type: 'scan', raw };
      return { type: 'none' };
    }

    const ch = keyToChar(k);
    if (ch === null) {
      this.reset();
      return { type: 'none' };
    }
    this.buffer += ch;
    this.last = k.time;
    return { type: 'buffering' };
  }
}
