import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

const FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE'] as const;

let prepared = false;

function ensurePrepared() {
  if (prepared) return;
  prepared = true;
  // Serve the wasm from our own origin; never a CDN.
  prepareZXingModule({
    fireImmediately: true,
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
    },
  });
}

/** Reads the first retail barcode (EAN-13, EAN-8, UPC-A, UPC-E) from an image. */
export async function readBarcodeFromImage(input: Blob | ImageData): Promise<string | null> {
  ensurePrepared();
  const results = await readBarcodes(input, {
    formats: [...FORMATS],
    tryHarder: true,
    maxNumberOfSymbols: 1,
  });
  return results[0]?.text?.replace(/\D/g, '') || null;
}
