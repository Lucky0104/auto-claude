import { describe, expect, it } from "vitest";
import { slugify, normalizeLanguage } from "@/lib/templates/slug";
import {
  fillTemplate,
  firstNameOf,
  hasClassifiableText,
} from "@/lib/templates/fill";
import { sanitizeCellText } from "@/lib/sheets/sync";

describe("slugify", () => {
  it("strips emoji and punctuation from sheet labels", () => {
    expect(slugify("💰 IVF Cost")).toBe("ivf_cost");
    expect(slugify("🏥 Treatment Available?")).toBe("treatment_available");
    expect(slugify("👋 Hi / Greeting")).toBe("hi_greeting");
    expect(slugify("⭐ Negative Review (Empathy)")).toBe(
      "negative_review_empathy",
    );
    expect(slugify("🗺️ Not Present in City")).toBe("not_present_in_city");
  });

  it("is stable when only the emoji changes", () => {
    expect(slugify("💰 IVF Cost")).toBe(slugify("🪙 IVF Cost"));
  });
});

describe("normalizeLanguage", () => {
  it("maps decorated headers to canonical keys", () => {
    expect(normalizeLanguage("🇮🇳 Hindi (Easy)")).toBe("hindi");
    expect(normalizeLanguage("🌐 English (Easy)")).toBe("english");
    expect(normalizeLanguage("✨ Hinglish")).toBe("hinglish");
    expect(normalizeLanguage("🔵 Bengali")).toBe("bengali");
    expect(normalizeLanguage("🟠 Marathi")).toBe("marathi");
  });

  it("prefers hinglish over hindi when both words appear", () => {
    expect(normalizeLanguage("Hinglish (Hindi in Latin)")).toBe("hinglish");
  });
});

describe("fillTemplate", () => {
  it("fills [Name] variants across languages", () => {
    expect(
      fillTemplate("Dear [Name], welcome!", { name: "Priya" }),
    ).toBe("Dear Priya, welcome!");
    expect(fillTemplate("प्रिय [नाम], धन्यवाद!", { name: "Priya" })).toBe(
      "प्रिय Priya, धन्यवाद!",
    );
    expect(
      fillTemplate("Dear [Patient Name], sorry!", { name: "Priya" }),
    ).toBe("Dear Priya, sorry!");
    expect(
      fillTemplate("প্রিয় [রোগীর নাম], ধন্যবাদ", { name: "Priya" }),
    ).toBe("প্রিয় Priya, ধন্যবাদ");
    expect(
      fillTemplate("प्रिय [रुग्णाचे नाव], आभार", { name: "Priya" }),
    ).toBe("प्रिय Priya, आभार");
  });

  it("strips the greeting cleanly when name is missing", () => {
    const out = fillTemplate("Dear [Name], thank you for your review!", {
      name: null,
    });
    expect(out).not.toContain("[");
    expect(out).not.toMatch(/^Dear\s*,/);
    expect(out).toContain("thank you for your review!");
  });

  it("fills [City] with the extracted city or a generic per language", () => {
    expect(
      fillTemplate("We are not in [City] yet.", { city: "Jaipur" }),
    ).toBe("We are not in Jaipur yet.");
    expect(
      fillTemplate("अभी [शहर] में हमारा केंद्र नहीं है।", {
        city: null,
        language: "hindi",
      }),
    ).toContain("आपके शहर");
    expect(
      fillTemplate("We are not in [City] yet.", {
        city: null,
        language: "english",
      }),
    ).toContain("your city");
  });
});

describe("firstNameOf", () => {
  it("cleans IG usernames", () => {
    expect(firstNameOf("priya_sharma92")).toBe("Priya");
    expect(firstNameOf("Rahul Verma")).toBe("Rahul");
    expect(firstNameOf("123456")).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});

describe("hasClassifiableText", () => {
  it("rejects emoji-only, mention-only, and empty messages", () => {
    expect(hasClassifiableText("😂😂🔥")).toBe(false);
    expect(hasClassifiableText("@friend.one @friend2")).toBe(false);
    expect(hasClassifiableText("")).toBe(false);
    expect(hasClassifiableText("   ")).toBe(false);
    expect(hasClassifiableText("!!!")).toBe(false);
  });

  it("accepts real text in any script", () => {
    expect(hasClassifiableText("IVF ka kharcha kitna hai?")).toBe(true);
    expect(hasClassifiableText("आईवीएफ का खर्च?")).toBe(true);
    expect(hasClassifiableText("খরচ কত?")).toBe(true);
    expect(hasClassifiableText("hi")).toBe(true);
  });
});

describe("sanitizeCellText", () => {
  it("strips mojibake emoji artifacts but keeps real text", () => {
    const dirty = "ज़्यादा जानकारी के लिए ð +91 893 893 5959 पर कॉल करें।";
    const clean = sanitizeCellText(dirty);
    expect(clean).not.toContain("ð");
    expect(clean).toContain("+91 893 893 5959");
    expect(clean).toContain("ज़्यादा जानकारी");
  });

  it("keeps intact emoji and Devanagari untouched", () => {
    const text = "नमस्ते! ✨ आपका स्वागत है।";
    expect(sanitizeCellText(text)).toBe(text);
  });
});
