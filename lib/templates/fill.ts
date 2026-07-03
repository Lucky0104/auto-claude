/**
 * Placeholder filling for reply templates.
 *
 * Sheets use tokens like [Name], [Patient Name], [नाम], [নাম], [नाव],
 * [रुग्णाचे नाव], [রোগীর নাম] for the commenter and [City], [शहर], [শহর]
 * for a mentioned city. Missing values strip the token and tidy leftovers.
 */

const NAME_TOKEN = /\[[^\]\n]{0,40}?(?:name|नाम|নাম|नाव)\]/giu;
const CITY_TOKEN = /\[(?:[^\]\n]{0,20}?)?(?:city|शहर|শহর|शहर)\]/giu;

const GENERIC_CITY: Record<string, string> = {
  english: "your city",
  hinglish: "aapke sheher",
  hindi: "आपके शहर",
  bengali: "আপনার শহর",
  marathi: "तुमच्या शहरात",
};

function tidy(text: string): string {
  return (
    text
      // dangling greeting like "Dear ," / "प्रिय ," / "প্রিয় ,"
      .replace(/(^|\n)\s*(dear|प्रिय|প্রিয়|prio)\s*[,，]\s*/giu, "$1")
      .replace(/[ \t]+([,.!?])/g, "$1")
      .replace(/,\s*,/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/^[ \t]+|[ \t]+$/gm, "")
  );
}

/** First "word" of a display name, cleaned for reply use. */
export function firstNameOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[_.]+/g, " ") // IG usernames: priya_sharma92 → priya sharma92
    .replace(/\d+/g, " ")
    .trim();
  const first = cleaned.split(/\s+/)[0];
  if (!first || first.length < 2) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export function fillTemplate(
  body: string,
  opts: {
    name?: string | null;
    city?: string | null;
    language?: string | null;
  },
): string {
  let out = body;

  if (opts.name) {
    out = out.replace(NAME_TOKEN, opts.name);
  } else {
    out = out.replace(NAME_TOKEN, "");
  }

  if (CITY_TOKEN.test(out)) {
    const city =
      opts.city ??
      GENERIC_CITY[opts.language ?? "english"] ??
      GENERIC_CITY.english;
    out = out.replace(CITY_TOKEN, city);
  }

  return tidy(out);
}

/**
 * True when the message has no classifiable text: empty, emoji-only, or
 * pure @-mentions / #hashtags. These skip the classifier entirely.
 */
export function hasClassifiableText(message: string | null | undefined): boolean {
  if (!message) return false;
  const stripped = message
    .replace(/[@#][\w.]+/g, " ")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, " ")
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
  return stripped.length >= 2;
}
