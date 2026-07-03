import { createHmac, timingSafeEqual } from "crypto";
import { env } from "@/lib/env";

/**
 * Meta webhook parsing — pure functions, unit-tested.
 */

export interface NormalizedComment {
  platform: "facebook" | "instagram";
  /** FB page id, or IG business account id for instagram events. */
  accountId: string;
  commentId: string;
  postId: string | null;
  /** Non-null when this is a reply to another comment (nested). */
  parentCommentId: string | null;
  commenterId: string | null;
  commenterName: string | null;
  message: string;
  raw: unknown;
}

export function verifySignature(
  rawBody: string,
  header: string | null | undefined,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", env().META_APP_SECRET)
    .update(rawBody, "utf8")
    .digest("hex");
  const a = Buffer.from(header.slice("sha256=".length));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface FbFeedValue {
  item?: string;
  verb?: string;
  comment_id?: string;
  post_id?: string;
  parent_id?: string;
  from?: { id?: string; name?: string };
  message?: string;
}

interface IgCommentValue {
  id?: string;
  text?: string;
  from?: { id?: string; username?: string };
  media?: { id?: string };
  parent_id?: string;
}

interface WebhookEntry {
  id?: string;
  changes?: Array<{ field?: string; value?: unknown }>;
}

export interface WebhookBody {
  object?: string;
  entry?: WebhookEntry[];
}

/**
 * Extracts new visitor comments from a (possibly batched) webhook delivery.
 * Drops: non-comment changes, edits/deletes, and echoes of the page's/IG
 * account's own comments (loop prevention happens HERE, before any insert).
 */
export function parseWebhook(body: WebhookBody): NormalizedComment[] {
  const out: NormalizedComment[] = [];
  if (!body?.entry) return out;

  for (const entry of body.entry) {
    const accountId = entry.id;
    if (!accountId || !entry.changes) continue;

    for (const change of entry.changes) {
      if (body.object === "page" && change.field === "feed") {
        const v = (change.value ?? {}) as FbFeedValue;
        if (v.item !== "comment" || v.verb !== "add") continue;
        if (!v.comment_id) continue;
        // Echo: the page commenting (our own auto-replies included)
        if (v.from?.id && v.from.id === accountId) continue;

        const parent =
          v.parent_id && v.post_id && v.parent_id !== v.post_id
            ? v.parent_id
            : null;

        out.push({
          platform: "facebook",
          accountId,
          commentId: v.comment_id,
          postId: v.post_id ?? null,
          parentCommentId: parent,
          commenterId: v.from?.id ?? null,
          commenterName: v.from?.name ?? null,
          message: v.message ?? "",
          raw: change.value,
        });
      } else if (body.object === "instagram" && change.field === "comments") {
        const v = (change.value ?? {}) as IgCommentValue;
        if (!v.id) continue;
        // Echo: the IG business account commenting (our replies included)
        if (v.from?.id && v.from.id === accountId) continue;

        out.push({
          platform: "instagram",
          accountId,
          commentId: v.id,
          postId: v.media?.id ?? null,
          parentCommentId: v.parent_id ?? null,
          commenterId: v.from?.id ?? null,
          commenterName: v.from?.username ?? null,
          message: v.text ?? "",
          raw: change.value,
        });
      }
    }
  }
  return out;
}
