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
  try {
    console.log("[meta/login] starting");
    const state = randomUUID();

    console.log("[meta/login] calling env()");
    const e = env();
    console.log("[meta/login] env() ok");

    const sig = createHmac("sha256", e.META_APP_SECRET).update(state).digest("hex");
    const redirectUri = `${appUrl()}/api/meta/callback`;

    console.log("[meta/login] redirectUri:", redirectUri);
    const oauthUrl = oauthDialogUrl(redirectUri, state);
    console.log("[meta/login] oauthUrl ok, redirecting");

    const response = NextResponse.redirect(oauthUrl);
    response.cookies.set("meta_oauth_state", `${state}.${sig}`, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 600,
      path: "/api/meta",
    });
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[meta/login] ERROR:", msg);
    return NextResponse.json({ error: "login_init_failed", detail: msg }, { status: 500 });
  }
}
