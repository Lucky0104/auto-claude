import pLimit from "p-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import { GraphError, postFbReply, postIgReply } from "@/lib/meta/graph";
import { classifyComment } from "@/lib/classify/classifier";
import { lookupTemplate } from "@/lib/templates/lookup";
import { fillTemplate, firstNameOf, hasClassifiableText } from "@/lib/templates/fill";
import { settingsOf } from "@/lib/types";
import type { CommentEvent } from "@/lib/types";
import { log } from "@/lib/log";

/**
 * Claims pending comment events and drives each through:
 *   pre-filters → classify → gate → template → reply.
 *
 * State machine: received → processing → classified → replying →
 * replied | skipped | failed | needs_review.
 *
 * "Never reply twice" invariants:
 *  - UNIQUE(platform, comment_id) dedupes webhook redeliveries at insert;
 *  - claim_comment_events() atomically flips received→processing, so
 *    concurrent runners can't double-claim;
 *  - status='replying' is set immediately BEFORE the Graph POST; failures
 *    past that point land in needs_review and are never auto-retried.
 */
export async function processEvents(ids?: number[]): Promise<{
  claimed: number;
  replied: number;
  skipped: number;
  failed: number;
}> {
  const admin = createAdminClient();

  const { data: events, error } = await admin.rpc("claim_comment_events", {
    p_ids: ids ?? null,
    p_batch: 25,
  });
  if (error) {
    log.error("claim failed", { err: error.message });
    return { claimed: 0, replied: 0, skipped: 0, failed: 0 };
  }

  const claimed = (events ?? []) as CommentEvent[];
  const counts = { claimed: claimed.length, replied: 0, skipped: 0, failed: 0 };
  if (claimed.length === 0) return counts;

  const limit = pLimit(5);
  await Promise.all(
    claimed.map((event) =>
      limit(async () => {
        try {
          const outcome = await processOne(event);
          if (outcome === "replied") counts.replied++;
          else if (outcome === "skipped") counts.skipped++;
          else counts.failed++;
        } catch (err) {
          counts.failed++;
          log.error("event processing crashed", {
            eventId: event.id,
            err: err instanceof Error ? err.message : String(err),
          });
        }
      }),
    ),
  );

  return counts;
}

type Outcome = "replied" | "skipped" | "failed" | "needs_review";

async function processOne(event: CommentEvent): Promise<Outcome> {
  const admin = createAdminClient();

  const update = (fields: Partial<CommentEvent>) =>
    admin.from("comment_events").update(fields).eq("id", event.id);

  const skip = async (reason: string): Promise<Outcome> => {
    await update({ status: "skipped", skip_reason: reason });
    return "skipped";
  };

  // -- pre-filters (no API cost) --------------------------------------------
  if (event.parent_comment_id) return skip("reply_depth");
  if (!hasClassifiableText(event.message)) return skip("no_text");

  // -- workspace context ----------------------------------------------------
  const [{ data: workspace }, { data: page }, { data: templates }] =
    await Promise.all([
      admin
        .from("workspaces")
        .select("settings")
        .eq("id", event.workspace_id)
        .single(),
      admin
        .from("connected_pages")
        .select("page_token_enc")
        .eq("page_id", event.page_id)
        .single(),
      admin
        .from("response_templates")
        .select("query_type_key, query_type_label, language_key")
        .eq("workspace_id", event.workspace_id)
        .eq("is_active", true),
    ]);

  if (!page?.page_token_enc) {
    await update({ status: "failed", error: "page token missing" });
    return "failed";
  }
  if (!templates || templates.length === 0) {
    return skip("no_templates_synced");
  }

  const settings = settingsOf({ settings: workspace?.settings ?? null });

  // -- classify -------------------------------------------------------------
  const typeMap = new Map<string, string>();
  for (const t of templates) {
    if (!typeMap.has(t.query_type_key)) {
      typeMap.set(t.query_type_key, t.query_type_label);
    }
  }
  const languages = [...new Set(templates.map((t) => t.language_key))];

  let classification;
  const classifyStart = Date.now();
  try {
    classification = await classifyComment(event.message ?? "", {
      queryTypes: [...typeMap.entries()].map(([key, label]) => ({
        key,
        label,
      })),
      languages,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await update({
      status: event.attempts >= 3 ? "failed" : "received",
      claimed_at: null,
      error: `classify: ${message}`,
    });
    return "failed";
  }

  await update({
    status: "classified",
    classified_type: classification.queryType,
    classified_language: classification.language,
    confidence: classification.confidence,
    extracted_name: classification.commenterName,
    extracted_city: classification.city,
  });

  // Record AI token usage (best-effort; never blocks the reply path).
  admin
    .from("ai_logs")
    .insert({
      workspace_id: event.workspace_id,
      comment_event_id: event.id,
      model: classification.model,
      input_tokens: classification.usage.inputTokens,
      output_tokens: classification.usage.outputTokens,
      latency_ms: Date.now() - classifyStart,
    })
    .then(({ error }) => {
      if (error) log.warn("ai_logs insert failed", { err: error.message });
    });

  // -- gates ----------------------------------------------------------------
  if (classification.isSpam) return skip("spam");
  if (
    classification.queryType === "unknown" ||
    classification.confidence < settings.confidence_threshold
  ) {
    return skip("low_confidence");
  }

  // -- template -------------------------------------------------------------
  const template = await lookupTemplate(
    admin,
    event.workspace_id,
    classification.queryType,
    classification.language,
    settings.default_language,
  );
  if (!template) return skip("no_template");

  const replyText = fillTemplate(template.body, {
    name:
      firstNameOf(classification.commenterName) ??
      firstNameOf(event.commenter_name),
    city: classification.city,
    language: template.language_key,
  });

  // -- reply (point of no return) -------------------------------------------
  const { data: guarded } = await admin
    .from("comment_events")
    .update({ status: "replying", reply_text: replyText })
    .eq("id", event.id)
    .eq("status", "classified")
    .select("id");
  if (!guarded || guarded.length === 0) {
    // Someone else moved this event — do NOT post.
    log.warn("replying guard lost", { eventId: event.id });
    return "failed";
  }

  try {
    const pageToken = decryptToken(page.page_token_enc);
    const replyId =
      event.platform === "facebook"
        ? await postFbReply(event.comment_id, replyText, pageToken)
        : await postIgReply(event.comment_id, replyText, pageToken);

    await update({
      status: "replied",
      reply_comment_id: replyId,
      replied_at: new Date().toISOString(),
    });
    return "replied";
  } catch (err) {
    if (err instanceof GraphError) {
      if (err.isAuthError) {
        await admin
          .from("meta_connections")
          .update({ status: "invalid" })
          .eq(
            "id",
            (
              await admin
                .from("connected_pages")
                .select("connection_id")
                .eq("page_id", event.page_id)
                .single()
            ).data?.connection_id ?? "",
          );
        await update({
          status: "failed",
          error: `token_invalid: ${err.message}`,
        });
        return "failed";
      }
      // Pure rate limiting: Meta rejected the request before executing it, so
      // no reply landed and it is safe to requeue. Respect the attempts cap
      // (incremented at claim time) — the sweeper fails it past 3 tries.
      if (err.isRateLimited && event.attempts < 3) {
        await update({
          status: "received",
          claimed_at: null,
          error: `rate_limited (code ${err.code}): ${err.message}`,
        });
        return "failed";
      }
      // The POST may or may not have landed — never auto-retry past this point.
      await update({
        status: "needs_review",
        error: `reply failed (code ${err.code}): ${err.message}`,
      });
      return "needs_review";
    }
    await update({
      status: "needs_review",
      error: `reply failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return "needs_review";
  }
}
