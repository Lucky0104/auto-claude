import { createHmac, randomUUID } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl, env } from "@/lib/env";
import { oauthDialogUrl } from "@/lib/meta/graph";

export const runtime = "nodejs";

/**
 * Starts the "Login with Facebook" flow. CSRF protection: random state,
 * HMAC-signed, mirrored in an httpOnly cookie and the OAuth state param.
 */
export function GET(request: NextRequest) {
  void request;
  const state = randomUUID();
  const sig = createHmac("sha256", env().META_APP_SECRET)
    .update(state)
    .digest("hex");

  const redirectUri = `${appUrl()}/api/meta/callback`;
  const response = NextResponse.redirect(oauthDialogUrl(redirectUri, state));

  response.cookies.set("meta_oauth_state", `${state}.${sig}`, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 600,
    path: "/api/meta",
  });

  return response;
}
