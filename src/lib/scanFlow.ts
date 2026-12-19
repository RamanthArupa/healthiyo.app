// When to offer "Read the label instead" (the fallback card on the Scan tab).

export type FallbackReason = 'no_code' | 'unknown_product' | 'no_ingredients';

/** An uploaded photo that decoded to no barcode or menu QR. */
export function fallbackAfterPhoto(rawCode: string | null): FallbackReason | null {
  return rawCode && rawCode.trim() ? null : 'no_code';
}

/**
 * A product was found and checked: offer the label when every profile's result
 * is no_data or cant_verify (ingredients or allergens missing). A household with
 * any real verdict (green, amber, red, mismatch) does not get the fallback.
 */
export function fallbackAfterVerdict(statuses: string[] | null | undefined): FallbackReason | null {
  if (!statuses || statuses.length === 0) return null;
  return statuses.every((s) => s === 'no_data' || s === 'cant_verify') ? 'no_ingredients' : null;
}
