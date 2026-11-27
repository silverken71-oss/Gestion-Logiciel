import { useEffect, useRef } from 'react';
import { WedgeDetector } from './wedge-detector.js';

/** Vrai si la cible est un champ de saisie texte (hors champ de scan dédié). */
export function isForeignTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.dataset['scanField'] !== undefined) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'file'].includes(
      target.type,
    );
  }
  return false;
}

/**
 * Écouteur global de douchette : capte une rafale rapide terminée par Entrée même si aucun champ
 * n'a le focus. Ignoré quand un autre champ texte a le focus (la saisie lui appartient).
 */
export function useKeyboardWedge(onScan: (raw: string) => void, enabled = true): void {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const detector = new WedgeDetector();
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isForeignTextField(e.target)) {
        detector.reset();
        return;
      }
      const out = detector.push({
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        time: e.timeStamp,
      });
      if (out.type === 'scan') {
        e.preventDefault();
        handler.current(out.raw);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [enabled]);
}
