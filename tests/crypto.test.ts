import { describe, expect, it, beforeAll } from "vitest";

// env() validates the whole schema lazily, so provide a full valid set before
// importing crypto. The key below is exactly 32 bytes, base64-encoded.
beforeAll(() => {
  process.env.META_APP_ID ??= "test-app-id";
  process.env.META_APP_SECRET ??= "test-app-secret";
  process.env.META_VERIFY_TOKEN ??= "test-verify-token";
  process.env.ANTHROPIC_API_KEY ??= "test-anthropic-key";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
  process.env.JOBS_SECRET ??= "test-jobs-secret-16chars";
  process.env.NEXT_PUBLIC_APP_URL ??= "https://example.com";
  // 32 zero-bytes, base64 (44 chars) — a valid AES-256 key.
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32).toString("base64");
});

describe("token encryption", () => {
  it("round-trips a token through AES-256-GCM", async () => {
    const { encryptToken, decryptToken } = await import("@/lib/crypto");
    const plain = "EAABsomeLongFacebookAccessToken1234567890";
    const blob = encryptToken(plain);
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob).not.toContain(plain);
    expect(decryptToken(blob)).toBe(plain);
  });

  it("produces a distinct ciphertext each time (random IV)", async () => {
    const { encryptToken } = await import("@/lib/crypto");
    expect(encryptToken("same")).not.toBe(encryptToken("same"));
  });

  it("rejects a tampered ciphertext (GCM auth tag)", async () => {
    const { encryptToken, decryptToken } = await import("@/lib/crypto");
    const blob = encryptToken("secret");
    const raw = Buffer.from(blob.slice("v1:".length), "base64");
    raw[raw.length - 1] ^= 0xff; // flip a ciphertext byte
    const tampered = `v1:${raw.toString("base64")}`;
    expect(() => decryptToken(tampered)).toThrow();
  });

  it("rejects an unknown version prefix", async () => {
    const { decryptToken } = await import("@/lib/crypto");
    expect(() => decryptToken("v2:abcd")).toThrow(
      /Unknown token encryption format/,
    );
  });
});

describe("TOKEN_ENCRYPTION_KEY validation", () => {
  it("accepts a 32-byte base64 key (env resolves without throwing)", async () => {
    const { env } = await import("@/lib/env");
    expect(() => env()).not.toThrow();
    // A 32-char base64 string decodes to 24 bytes — the bug the refine catches.
    expect(Buffer.from("A".repeat(32), "base64").length).toBe(24);
    // The configured key decodes to exactly 32 bytes.
    expect(
      Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, "base64").length,
    ).toBe(32);
  });
});
