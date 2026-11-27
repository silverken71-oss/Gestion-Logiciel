/** Retour de scan sonore (WebAudio, aucun fichier audio) et vibration ; désactivable. */

export type ScanOutcome = 'ok' | 'warning' | 'error';

/** Durée d'affichage minimale du retour visuel (§ Interaction : ≥ 2 s). */
export const FEEDBACK_VISIBLE_MS = 2500;

interface Tone {
  freq: number;
  ms: number;
}

/** Séquences de tonalités par résultat : aigu court (OK), deux notes (alerte), grave long (erreur). */
export const TONES: Readonly<Record<ScanOutcome, readonly Tone[]>> = {
  ok: [{ freq: 1200, ms: 90 }],
  warning: [
    { freq: 900, ms: 90 },
    { freq: 900, ms: 90 },
  ],
  error: [{ freq: 220, ms: 350 }],
};

let soundOn = true;

/**
 * Préférence « son du scan » (désactivable, § Interaction). Tenue en mémoire : sa persistance
 * relève des préférences de l'application (WP8), pas de `localStorage` (règle §5.13).
 */
export function isSoundEnabled(): boolean {
  return soundOn;
}

export function setSoundEnabled(on: boolean): void {
  soundOn = on;
}

let ctx: AudioContext | undefined;

/** Joue le bip du résultat ; sans effet si le son est désactivé ou indisponible. */
export function scanFeedback(outcome: ScanOutcome, enabled = isSoundEnabled()): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(outcome === 'error' ? [200] : [60]);
  }
  if (!enabled || typeof AudioContext === 'undefined') return;
  try {
    ctx ??= new AudioContext();
    const audio = ctx;
    void audio.resume();
    let t = audio.currentTime;
    for (const tone of TONES[outcome]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = tone.freq;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + tone.ms / 1000);
      t += tone.ms / 1000 + 0.05;
    }
  } catch {
    // Le son est un confort : jamais bloquant.
  }
}
