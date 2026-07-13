import { NextResponse, type NextRequest } from "next/server";
import { parseSignedRequest } from "@/lib/meta/signed-request";
import { createAdminClient } from "@/lib/supabase/admin";
import { log } from "@/lib/log";

export const runtime = "nodejs";

/**
 * Meta Deauthorize Callback — fired when a user removes the app in their
 * Facebook settings. Marks their connections revoked and pauses their pages
 * so the dashboard shows "Reconnect Facebook" immediately.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const signedRequest = form?.get("signed_request");
  if (typeof signedRequest !== "string") {
    return NextResponse.json({ error: "missing signed_request" }, { status: 400 });
  }

  const payload = parseSignedRequest(signedRequest);
  const fbUserId = payload?.user_id;
  if (!payload || typeof fbUserId !== "string") {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  const admin = createAdminClient();

  // The user removed the app: the token is already invalid, so null the
  // ciphertext (hygiene) alongside marking the connection revoked.
  const { data: connections } = await admin
    .from("meta_connections")
    .update({ status: "revoked", user_token_enc: null })
    .eq("fb_user_id", fbUserId)
    .select("id");

  for (const conn of connections ?? []) {
    await admin
      .from("connected_pages")
      .update({
        fb_enabled: false,
        ig_enabled: false,
        webhook_subscribed: false,
        page_token_enc: null,
      })
      .eq("connection_id", conn.id);
  }

  log.info("deauthorize processed", { fbUserId });
  return NextResponse.json({ success: true });
}
