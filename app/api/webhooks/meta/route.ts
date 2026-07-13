import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { env } from "@/lib/env";
import { parseWebhook, verifySignature, type WebhookBody } from "@/lib/meta/webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import { processEvents } from "@/lib/pipeline/process";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Webhook verification handshake (Meta App Dashboard → Verify and save). */
export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  if (
    params.get("hub.mode") === "subscribe" &&
    params.get("hub.verify_token") === env().META_VERIFY_TOKEN
  ) {
    return new NextResponse(params.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/**
 * Comment delivery. Fast path: verify HMAC → dedupe-insert → 200. The
 * classify/reply work continues in after() so Meta gets its ACK quickly.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  const signatureValid = verifySignature(
    rawBody,
    request.headers.get("x-hub-signature-256"),
  );

  const admin = createAdminClient();

  // Raw-delivery ledger: record every verified delivery, including ones that
  // map to no processable comment (edits, deletes, unknown pages). Best-effort.
  const recordDelivery = (body: WebhookBody | null, commentCount: number) =>
    admin
      .from("webhook_events")
      .insert({
        object: body?.object ?? null,
        signature_valid: signatureValid,
        entry_count: body?.entry?.length ?? 0,
        comment_count: commentCount,
        processed: commentCount > 0,
        raw: body,
      })
      .then(({ error }) => {
        if (error) log.warn("webhook_events insert failed", { err: error.message });
      });

  if (!signatureValid) {
    void recordDelivery(null, 0);
    return new NextResponse("Invalid signature", { status: 403 });
  }

  let body: WebhookBody;
  try {
    body = JSON.parse(rawBody);
  } catch {
    void recordDelivery(null, 0);
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const comments = parseWebhook(body);
  void recordDelivery(body, comments.length);
  if (comments.length === 0) return NextResponse.json({ ok: true });

  // Resolve which accounts we manage (FB page ids + IG account ids)
  const fbIds = [
    ...new Set(
      comments.filter((c) => c.platform === "facebook").map((c) => c.accountId),
    ),
  ];
  const igIds = [
    ...new Set(
      comments
        .filter((c) => c.platform === "instagram")
        .map((c) => c.accountId),
    ),
  ];

  const pages: Array<{
    page_id: string;
    ig_account_id: string | null;
    workspace_id: string;
  }> = [];

  if (fbIds.length > 0) {
    const { data } = await admin
      .from("connected_pages")
      .select("page_id, ig_account_id, workspace_id")
      .in("page_id", fbIds);
    pages.push(...(data ?? []));
  }
  if (igIds.length > 0) {
    const { data } = await admin
      .from("connected_pages")
      .select("page_id, ig_account_id, workspace_id")
      .in("ig_account_id", igIds);
    pages.push(...(data ?? []));
  }

  const byFb = new Map(pages.map((p) => [p.page_id, p]));
  const byIg = new Map(
    pages.filter((p) => p.ig_account_id).map((p) => [p.ig_account_id!, p]),
  );

  const rows = comments.flatMap((c) => {
    const page =
      c.platform === "facebook" ? byFb.get(c.accountId) : byIg.get(c.accountId);
    if (!page) return []; // unknown page (or dashboard test payload) — ignore
    return [
      {
        workspace_id: page.workspace_id,
        page_id: page.page_id,
        platform: c.platform,
        comment_id: c.commentId,
        post_id: c.postId,
        parent_comment_id: c.parentCommentId,
        commenter_id: c.commenterId,
        commenter_name: c.commenterName,
        message: c.message,
        raw: c.raw,
      },
    ];
  });

  if (rows.length === 0) return NextResponse.json({ ok: true });

  // Dedupe backbone: ON CONFLICT (platform, comment_id) DO NOTHING; only
  // freshly-inserted rows come back and get processed.
  const { data: inserted, error } = await admin
    .from("comment_events")
    .upsert(rows, {
      onConflict: "platform,comment_id",
      ignoreDuplicates: true,
    })
    .select("id");

  if (error) {
    log.error("webhook insert failed", { err: error.message });
    // Meta redelivers on 5xx; dedupe makes that safe.
    return new NextResponse("Insert failed", { status: 500 });
  }

  const ids = (inserted ?? []).map((r) => r.id as number);
  if (ids.length > 0) {
    after(async () => {
      try {
        await processEvents(ids);
      } catch (err) {
        log.error("after() processing failed", {
          err: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  return NextResponse.json({ ok: true, received: ids.length });
}
