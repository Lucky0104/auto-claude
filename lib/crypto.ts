import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { env } from "@/lib/env";

/**
 * AES-256-GCM encryption for Meta tokens at rest.
 * Format: "v1:" + base64(iv[12] ‖ authTag[16] ‖ ciphertext) — versioned for
 * future key rotation.
 */
const VERSION = "v1";

function key(): Buffer {
  const k = Buffer.from(env().TOKEN_ENCRYPTION_KEY, "base64");
  if (k.length !== 32) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes base64-encoded");
  }
  return k;
}

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${Buffer.concat([iv, tag, ct]).toString("base64")}`;
}

export function decryptToken(blob: string): string {
  const [version, b64] = blob.split(":", 2);
  if (version !== VERSION || !b64) {
    throw new Error("Unknown token encryption format");
  }
  const raw = Buffer.from(b64, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
    "utf8",
  );
}
