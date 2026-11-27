import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { scanFeedback } from './feedback.js';
import { CAMERA_FORMATS, loadZxing, toRawScan } from './zxing-loader.js';

export interface CameraScanProps {
  /** Lecture brute (identifiant de symbologie + contenu), à passer à `parseBarcode`. */
  onRead: (raw: string) => void;
  /** Appelé quand la caméra est inutilisable : l'écran doit proposer la saisie manuelle. */
  onUnavailable?: (reason: CameraProblem) => void;
}

export type CameraProblem =
  'INSECURE_CONTEXT' | 'NO_CAMERA_API' | 'DENIED' | 'NOT_FOUND' | 'ENGINE';

export const CAMERA_MESSAGES: Readonly<Record<CameraProblem, string>> = {
  INSECURE_CONTEXT:
    'La caméra exige une connexion sécurisée (HTTPS). Utilisez la douchette ou saisissez le code.',
  NO_CAMERA_API: "Ce navigateur ne permet pas d'utiliser la caméra. Saisissez le code à la main.",
  DENIED: "L'accès à la caméra est refusé. Autorisez-le dans le navigateur ou saisissez le code.",
  NOT_FOUND: 'Aucune caméra détectée. Utilisez la douchette ou saisissez le code.',
  ENGINE: 'Le lecteur de codes-barres n’a pas pu démarrer. Saisissez le code à la main.',
};

/** Classe l'échec d'ouverture de la caméra (testable sans navigateur). */
export function classifyCameraError(e: unknown): CameraProblem {
  const name = e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'DENIED';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'NOT_FOUND';
  return 'NO_CAMERA_API';
}

/** Vérifie les prérequis (contexte sécurisé, API disponible). */
export function checkCameraSupport(env: {
  isSecureContext: boolean;
  hasGetUserMedia: boolean;
}): CameraProblem | null {
  if (!env.isSecureContext) return 'INSECURE_CONTEXT';
  if (!env.hasGetUserMedia) return 'NO_CAMERA_API';
  return null;
}

const SCAN_INTERVAL_MS = 150;
const SAME_CODE_PAUSE_MS = 2000;

/** Scanner webcam : zxing-wasm chargé à la demande, caméra arrière, cadre de visée. */
export function CameraScanner({ onRead, onUnavailable }: CameraScanProps): ReactElement {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [starting, setStarting] = useState(true);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (p: CameraProblem): void => {
      if (stopped) return;
      setProblem(p);
      setStarting(false);
      onUnavailableRef.current?.(p);
    };

    void (async () => {
      const support = checkCameraSupport({
        isSecureContext: window.isSecureContext,
        hasGetUserMedia: typeof navigator.mediaDevices?.getUserMedia === 'function',
      });
      if (support) return fail(support);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (e) {
        return fail(classifyCameraError(e));
      }
      let reader: Awaited<ReturnType<typeof loadZxing>>;
      try {
        reader = await loadZxing();
      } catch {
        stream.getTracks().forEach((t) => {
          t.stop();
        });
        return fail('ENGINE');
      }
      const el = video.current;
      if (stopped || !el) return;
      el.srcObject = stream;
      await el.play().catch(() => undefined);
      setStarting(false);

      const canvas = document.createElement('canvas');
      let lastRaw = '';
      let lastAt = 0;
      const tick = async (): Promise<void> => {
        if (stopped) return;
        if (el.videoWidth > 0) {
          canvas.width = el.videoWidth;
          canvas.height = el.videoHeight;
          const g = canvas.getContext('2d', { willReadFrequently: true });
          if (g) {
            g.drawImage(el, 0, 0);
            const results = await reader
              .readBarcodes(g.getImageData(0, 0, canvas.width, canvas.height), {
                formats: CAMERA_FORMATS,
                tryHarder: true,
                maxNumberOfSymbols: 1,
              })
              .catch(() => []);
            const raw = results[0] ? toRawScan(results[0]) : null;
            const now = Date.now();
            if (raw && (raw !== lastRaw || now - lastAt > SAME_CODE_PAUSE_MS)) {
              lastRaw = raw;
              lastAt = now;
              scanFeedback('ok');
              onReadRef.current(raw);
            }
          }
        }
        timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => {
        t.stop();
      });
    };
  }, []);

  if (problem) {
    return <p role="alert">✕ {CAMERA_MESSAGES[problem]}</p>;
  }
  return (
    <div style={{ position: 'relative', maxWidth: 480 }}>
      <video
        ref={video}
        muted
        playsInline
        aria-label="Aperçu de la caméra"
        style={{ width: '100%' }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: '25% 10%',
          border: '3px solid #fff',
          outline: '2px solid #000',
          borderRadius: 8,
          pointerEvents: 'none',
        }}
      />
      <p role="status" aria-live="polite">
        {starting ? 'Démarrage de la caméra…' : 'Placez le code dans le cadre.'}
      </p>
    </div>
  );
}
