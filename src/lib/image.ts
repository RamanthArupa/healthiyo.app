/** Loads a file into something drawable, falling back to <img> for HEIC on browsers without createImageBitmap support for it. */
async function loadDrawable(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file);
  } catch {
    // HEIC and some formats only decode through <img> (e.g. Safari).
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      // The element keeps its decoded frame; revoke once it has loaded.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }
}

/** Shrinks a photo (including HEIC) to at most 1280 px on the long side as a JPEG data URL via a canvas. */
export async function shrinkImage(file: File, maxSide = 1280, quality = 0.85): Promise<string> {
  const source = await loadDrawable(file);
  const width = Math.max(1, source.width);
  const height = Math.max(1, source.height);
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process the photo');
  ctx.drawImage(source, 0, 0, outWidth, outHeight);
  if ('close' in source) source.close();
  return canvas.toDataURL('image/jpeg', quality);
}
