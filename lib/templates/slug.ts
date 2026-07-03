/**
 * Stable keys for query types & languages derived from sheet labels.
 * "💰 IVF Cost" → "ivf_cost"; keys survive emoji/punctuation edits so
 * classifier enums stay stable across sheet cosmetic changes.
 */

export function slugify(label: string): string {
  return label
    .normalize("NFKC")
    // strip emoji + joiners + variation selectors
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

const LANGUAGE_ALIASES: Array<[RegExp, string]> = [
  [/hinglish/i, "hinglish"],
  [/hindi/i, "hindi"],
  [/english/i, "english"],
  [/bengali|bangla/i, "bengali"],
  [/marathi/i, "marathi"],
  [/tamil/i, "tamil"],
  [/telugu/i, "telugu"],
  [/kannada/i, "kannada"],
  [/gujarati/i, "gujarati"],
  [/punjabi/i, "punjabi"],
];

/** Normalizes a sheet language column header to a canonical key. */
export function normalizeLanguage(header: string): string {
  for (const [pattern, key] of LANGUAGE_ALIASES) {
    if (pattern.test(header)) return key;
  }
  return slugify(header);
}
