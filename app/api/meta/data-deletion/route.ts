import { randomUUID } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/env";
import { parseSignedRequest } from "@/lib/meta/signed-request";
import { createAdminClient } from "@/lib/supabase/admin";
import { log } from "@/lib/log";

export const runtime = "nodejs";

/**
 * Meta Data Deletion Callback (required for Live apps).
 * Deletes the requesting FB user's connections + tokens and disables their
 * pages. Responds with a status URL + confirmation code as Meta requires.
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

  const confirmationCode = randomUUID().slice(0, 8);
  const admin = createAdminClient();

  const { data: connections } = await admin
    .from("meta_connections")
    .select("id")
    .eq("fb_user_id", fbUserId);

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

  await admin
    .from("meta_connections")
    .update({ user_token_enc: null, status: "revoked" })
    .eq("fb_user_id", fbUserId);

  log.info("data deletion processed", { fbUserId, confirmationCode });

  return NextResponse.json({
    url: `${appUrl()}/privacy#data-deletion`,
    confirmation_code: confirmationCode,
  });
}
