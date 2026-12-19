// Share text for a scan result. Default text never carries nicknames, health
// details, conditions, allergies, trigger foods, pregnancy, notes, reactions or
// credits. Shared by the browser and unit-tested.

export interface ShareProfileStatus {
  label: string;
  status: string;
}

export interface ShareInput {
  productName: string;
  brand: string | null;
  barcode: string;
  /** Per-profile statuses, aligned with the household cards. */
  statuses: ShareProfileStatus[];
  /** Strictest verdict code + reason text, used only for the nutrient/allergen/diet word. */
  reasonCode?: string | null;
  reasonText?: string | null;
  /** Best swap, if one exists. */
  swap?: { name: string; statuses: string[] } | null;
  /** Include nicknames (default off). */
  includeNicknames?: boolean;
  /** Include the reason word (default on). */
  includeReason?: boolean;
  /** App origin, e.g. window.location.origin. */
  origin: string;
}

export function shareUrl(origin: string, barcode: string): string {
  return `${origin.replace(/\/+$/, '')}/p/${barcode}`;
}

/** The public page link for WhatsApp (no native share). */
export function waShareLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Short reason word allowed in share text: the nutrient ("high salt"), "allergen"
 * or "diet". Anything else (conditions, trigger foods, pregnancy, additives,
 * goals) returns null so it is never shared.
 */
export function shareReasonWord(code: string | null | undefined, reasonText: string | null | undefined): string | null {
  if (!code) return null;
  if (code === 'allergen') return 'allergen';
  if (code.startsWith('diet_')) return 'diet';
  if (code.startsWith('nutrient')) {
    const text = reasonText ?? '';
    const nutrient = /^(salt|sugars|fat|saturates)\b/i.exec(text)?.[1]?.toLowerCase();
    if (!nutrient) return null;
    const level = /\bis high\b/i.test(text) ? 'high' : /\bis medium\b/i.test(text) ? 'medium' : null;
    return level ? `${level} ${nutrient}` : nutrient;
  }
  return null;
}

export function buildShareText(input: ShareInput): string {
  const includeNicknames = input.includeNicknames === true;
  const includeReason = input.includeReason !== false;

  const lines: string[] = [];
  lines.push(`${input.productName}${input.brand ? ` · ${input.brand}` : ''}`);

  const allGreen = input.statuses.length > 0 && input.statuses.every((s) => s.status === 'green');
  if (allGreen) {
    lines.push('Fine for our whole family: all green.');
  } else {
    const reason = includeReason ? shareReasonWord(input.reasonCode, input.reasonText) : null;
    const suffix = reason ? ` (${reason})` : '';
    if (includeNicknames) {
      const reds = input.statuses.filter((s) => s.status === 'red').map((s) => s.label);
      const ambers = input.statuses.filter((s) => s.status === 'amber').map((s) => s.label);
      const parts: string[] = [];
      if (reds.length > 0) parts.push(`Red for ${joinNames(reds)}`);
      if (ambers.length > 0) parts.push(`amber for ${joinNames(ambers)}`);
      lines.push(parts.length > 0 ? `${parts.join(', ')}${suffix}.` : `Not a fit for our family${suffix}.`);
    } else {
      const reds = input.statuses.filter((s) => s.status === 'red').length;
      const ambers = input.statuses.filter((s) => s.status === 'amber').length;
      const counts = [reds > 0 ? `${reds} red` : null, ambers > 0 ? `${ambers} amber` : null].filter(Boolean).join(', ');
      lines.push(`Not a fit for our family: ${counts || 'not checked'}${suffix}.`);
    }
  }

  if (input.swap) {
    const swapAllGreen = input.swap.statuses.length > 0 && input.swap.statuses.every((s) => s === 'green');
    lines.push(swapAllGreen ? `Better swap: ${input.swap.name}, green for everyone.` : `Better swap: ${input.swap.name}, suits everyone.`);
  }

  lines.push(shareUrl(input.origin, input.barcode));
  lines.push('Check any product for your own family · 20 free scans');
  return lines.join('\n');
}
