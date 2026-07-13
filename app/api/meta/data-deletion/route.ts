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

  // Collect this user's page ids so we can anonymize commenter PII on them.
  const connectionIds = (connections ?? []).map((c) => c.id);
  const { data: pages } = connectionIds.length
    ? await admin
        .from("connected_pages")
        .select("page_id")
        .in("connection_id", connectionIds)
    : { data: [] as { page_id: string }[] };
  const pageIds = (pages ?? []).map((p) => p.page_id);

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

  // GDPR posture: strip commenter-identifying content from stored events on
  // this user's pages (the deletion request covers data we hold about them).
  if (pageIds.length > 0) {
    await admin
      .from("comment_events")
      .update({ commenter_name: null, message: null, raw: null })
      .in("page_id", pageIds);
  }

  // Persist the code so the status URL can actually verify the request.
  await admin.from("data_deletion_requests").insert({
    confirmation_code: confirmationCode,
    fb_user_id: fbUserId,
    pages_affected: pageIds.length,
  });

  log.info("data deletion processed", { fbUserId, confirmationCode });

  return NextResponse.json({
    url: `${appUrl()}/api/meta/data-deletion/status?code=${confirmationCode}`,
    confirmation_code: confirmationCode,
  });
}
