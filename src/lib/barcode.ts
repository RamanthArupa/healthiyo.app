// zxing-wasm is large and only needed when the camera or a barcode photo is
// used, so it is loaded on demand instead of in the first bundle.

const FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE'] as const;

type ReaderModule = typeof import('zxing-wasm/reader');

let reader: ReaderModule | null = null;
let wasmUrl = '';
let prepared = false;

async function loadReader(): Promise<ReaderModule> {
  if (!reader) {
    const [mod, wasm] = await Promise.all([
      import('zxing-wasm/reader'),
      import('zxing-wasm/reader/zxing_reader.wasm?url'),
    ]);
    wasmUrl = wasm.default;
    reader = mod;
  }
  if (!prepared) {
    prepared = true;
    // Serve the wasm from our own origin; never a CDN.
    reader.prepareZXingModule({
      fireImmediately: true,
      overrides: {
        locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
      },
    });
  }
  return reader;
}

/** Reads the first retail barcode (EAN-13, EAN-8, UPC-A, UPC-E) from an image. */
export async function readBarcodeFromImage(input: Blob | ImageData): Promise<string | null> {
  const zx = await loadReader();
  const results = await zx.readBarcodes(input, {
    formats: [...FORMATS],
    tryHarder: true,
    maxNumberOfSymbols: 1,
  });
  return results[0]?.text?.replace(/\D/g, '') || null;
}
