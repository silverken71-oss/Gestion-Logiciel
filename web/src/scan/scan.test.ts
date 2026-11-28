import { describe, expect, it, vi } from 'vitest';
import { WedgeDetector } from './wedge-detector.js';
import { TONES, isSoundEnabled, setSoundEnabled } from './feedback.js';
import { createZxingLoader, toRawScan } from './zxing-loader.js';
import { checkCameraSupport, classifyCameraError } from './CameraScanner.js';
import { parseBarcode } from '@gestion-stock/shared/barcode';

/** Simule une rafale : `gap` ms entre caractères, puis Entrée. */
function burst(d: WedgeDetector, text: string, gap: number, start = 1000, enter = true) {
  let t = start;
  let out: ReturnType<WedgeDetector['push']> = { type: 'none' };
  for (const ch of text) {
    out = d.push({ key: ch, time: t });
    t += gap;
  }
  if (enter) out = d.push({ key: 'Enter', time: t });
  return out;
}

describe('WedgeDetector', () => {
  it('reconnaît une rafale rapide terminée par Entrée', () => {
    expect(burst(new WedgeDetector(), '4006381333931', 10)).toEqual({
      type: 'scan',
      raw: '4006381333931',
    });
  });

  it('ignore une frappe humaine lente', () => {
    expect(burst(new WedgeDetector(), '4006381333931', 120)).toEqual({ type: 'none' });
  });

  it('ignore une rafale trop courte', () => {
    expect(burst(new WedgeDetector(), '12', 5)).toEqual({ type: 'none' });
  });

  it('ignore Maj et accepte Ctrl+] comme séparateur GS', () => {
    const d = new WedgeDetector();
    let t = 0;
    for (const k of ['0', '1', 'Shift', '0', '3']) d.push({ key: k, time: (t += 5) });
    d.push({ key: ']', ctrlKey: true, time: (t += 5) });
    d.push({ key: '1', time: (t += 5) });
    t += 5;
    const out = d.push({ key: 'Enter', time: t });
    expect(out).toEqual({ type: 'scan', raw: '0103\x1D1' });
  });

  it('repart de zéro après une pause et ignore les raccourcis clavier', () => {
    const d = new WedgeDetector();
    d.push({ key: 'a', time: 0 });
    d.push({ key: 'b', time: 10 });
    const out = burst(d, '96385074', 5, 500);
    expect(out).toEqual({ type: 'scan', raw: '96385074' });
    expect(d.push({ key: 'c', ctrlKey: true, time: 900 })).toEqual({ type: 'none' });
  });

  it('la rafale AZERTY mal mappée est analysable de bout en bout', () => {
    // 4006381333931 tapé sans Maj sur AZERTY.
    const raw = burst(new WedgeDetector(), '\'àà-"_&"""ç"&', 5);
    expect(raw.type).toBe('scan');
    if (raw.type === 'scan') {
      const r = parseBarcode(raw.raw);
      expect(r.ok && r.parsed.gtin14).toBe('04006381333931');
    }
  });
});

describe('feedback', () => {
  it('définit un son distinct par résultat', () => {
    expect(TONES.error[0]?.freq).toBeLessThan(TONES.ok[0]?.freq ?? 0);
    expect(TONES.warning).toHaveLength(2);
  });

  it('préférence son désactivable', () => {
    expect(isSoundEnabled()).toBe(true);
    setSoundEnabled(false);
    expect(isSoundEnabled()).toBe(false);
    setSoundEnabled(true);
  });
});

describe('zxing-loader', () => {
  it('charge le moteur une seule fois et utilise le WASM auto-hébergé', async () => {
    const prepare = vi.fn();
    const reader = vi.fn(() =>
      Promise.resolve({ prepareZXingModule: prepare, readBarcodes: vi.fn() }),
    );
    const load = createZxingLoader({
      reader,
      wasmUrl: () => Promise.resolve('/assets/zxing_reader-abc.wasm'),
    });
    await Promise.all([load(), load()]);
    await load();
    expect(reader).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    const locate = (
      prepare.mock.calls[0]?.[0] as { overrides: { locateFile: (p: string, x: string) => string } }
    ).overrides.locateFile;
    expect(locate('zxing_reader.wasm', 'https://cdn.example/')).toBe(
      '/assets/zxing_reader-abc.wasm',
    );
  });

  it('permet de réessayer après un échec', async () => {
    let n = 0;
    const load = createZxingLoader({
      reader: () =>
        ++n === 1
          ? Promise.reject(new Error('réseau'))
          : Promise.resolve({ prepareZXingModule: vi.fn(), readBarcodes: vi.fn() }),
      wasmUrl: () => Promise.resolve('/x.wasm'),
    });
    await expect(load()).rejects.toThrow('réseau');
    await expect(load()).resolves.toBeDefined();
  });

  it('toRawScan préfixe la symbologie et rejette les lectures invalides', () => {
    expect(toRawScan({ isValid: true, text: '0103400912345676', symbologyIdentifier: ']d2' })).toBe(
      ']d20103400912345676',
    );
    expect(toRawScan({ isValid: false, text: 'x', symbologyIdentifier: ']d2' })).toBeNull();
    expect(toRawScan({ isValid: true, text: '', symbologyIdentifier: ']E0' })).toBeNull();
  });
});

describe('caméra : prérequis et erreurs', () => {
  it('contexte non sécurisé ou API absente → repli saisie', () => {
    expect(checkCameraSupport({ isSecureContext: false, hasGetUserMedia: true })).toBe(
      'INSECURE_CONTEXT',
    );
    expect(checkCameraSupport({ isSecureContext: true, hasGetUserMedia: false })).toBe(
      'NO_CAMERA_API',
    );
    expect(checkCameraSupport({ isSecureContext: true, hasGetUserMedia: true })).toBeNull();
  });

  it('classe les erreurs getUserMedia', () => {
    const named = (name: string): Error => Object.assign(new Error('x'), { name });
    expect(classifyCameraError(named('NotAllowedError'))).toBe('DENIED');
    expect(classifyCameraError(named('NotFoundError'))).toBe('NOT_FOUND');
    expect(classifyCameraError('?')).toBe('NO_CAMERA_API');
  });
});
