import { createHmac, timingSafeEqual } from "crypto";
import { env } from "@/lib/env";

/**
 * Parses & verifies a Meta `signed_request` (data deletion / deauthorize
 * callbacks). Returns the decoded payload or null if the signature is bad.
 */
export function parseSignedRequest(
  signedRequest: string,
): Record<string, unknown> | null {
  const [encodedSig, encodedPayload] = signedRequest.split(".", 2);
  if (!encodedSig || !encodedPayload) return null;

  const sig = Buffer.from(encodedSig, "base64url");
  const expected = createHmac("sha256", env().META_APP_SECRET)
    .update(encodedPayload)
    .digest();

  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(encodedPayload, "base64url").toString());
  } catch {
    return null;
  }
}
