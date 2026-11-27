/**
 * Chargement à la demande de zxing-wasm. Le module JS et le binaire WASM sont des assets du
 * build (même origine, aucune requête vers un CDN : CSP `connect-src 'self'`).
 */
import type { ReadResult, ReaderOptions } from 'zxing-wasm/reader';

export interface ZxingReader {
  readBarcodes(input: ImageData, options?: ReaderOptions): Promise<ReadResult[]>;
}

export interface ZxingImports {
  /** Import dynamique du module de lecture. */
  reader: () => Promise<{
    prepareZXingModule: (o: {
      overrides?: { locateFile?: (path: string, prefix: string) => string };
      fireImmediately?: boolean;
    }) => unknown;
    readBarcodes: ZxingReader['readBarcodes'];
  }>;
  /** URL du binaire WASM auto-hébergé. */
  wasmUrl: () => Promise<string>;
}

export const defaultImports: ZxingImports = {
  reader: () => import('zxing-wasm/reader'),
  wasmUrl: async () => (await import('zxing-wasm/reader/zxing_reader.wasm?url')).default,
};

/** Fabrique un chargeur qui n'initialise le moteur qu'une fois (réessayable après échec). */
export function createZxingLoader(
  imports: ZxingImports = defaultImports,
): () => Promise<ZxingReader> {
  let pending: Promise<ZxingReader> | undefined;
  return () => {
    pending ??= (async () => {
      const [mod, wasm] = await Promise.all([imports.reader(), imports.wasmUrl()]);
      await mod.prepareZXingModule({
        overrides: {
          locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasm : prefix + path),
        },
        fireImmediately: true,
      });
      return { readBarcodes: mod.readBarcodes };
    })().catch((e: unknown) => {
      pending = undefined;
      throw e;
    });
    return pending;
  };
}

export const loadZxing = createZxingLoader();

/** Formats de la caméra (§ stack) : EAN-13/8, UPC-A, Code 128, DataMatrix. */
export const CAMERA_FORMATS: ReaderOptions['formats'] = [
  'EAN-13',
  'EAN-8',
  'UPC-A',
  'Code128',
  'DataMatrix',
];

/** Texte brut à transmettre au parseur : identifiant de symbologie + contenu. */
export function toRawScan(
  r: Pick<ReadResult, 'text' | 'symbologyIdentifier' | 'isValid'>,
): string | null {
  if (!r.isValid || r.text === '') return null;
  return `${r.symbologyIdentifier}${r.text}`;
}
