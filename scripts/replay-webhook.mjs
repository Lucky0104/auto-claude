#!/usr/bin/env node
/**
 * Dedupe verification: sends the SAME signed Facebook-shaped webhook twice
 * and expects the deployment to record exactly one comment_events row.
 *
 * Usage:
 *   META_APP_SECRET=... node scripts/replay-webhook.mjs <app-url> <page-id>
 *
 * The synthetic comment id is unique per run; the reply POST to Graph will
 * fail (fake id), so the event ends as failed/needs_review — that's expected.
 * This script only proves: signature accepted, insert deduped.
 */
import { createHmac } from "node:crypto";

const [appUrl, pageId] = process.argv.slice(2);
const secret = process.env.META_APP_SECRET;

if (!appUrl || !pageId || !secret) {
  console.error(
    "Usage: META_APP_SECRET=... node scripts/replay-webhook.mjs <app-url> <page-id>",
  );
  process.exit(1);
}

const commentId = `${pageId}_replaytest_${Date.now()}`;
const body = JSON.stringify({
  object: "page",
  entry: [
    {
      id: pageId,
      time: Math.floor(Date.now() / 1000),
      changes: [
        {
          field: "feed",
          value: {
            item: "comment",
            verb: "add",
            comment_id: commentId,
            post_id: `${pageId}_replaypost`,
            parent_id: `${pageId}_replaypost`,
            from: { id: "replay_user", name: "Replay Test" },
            message: "IVF ka kharcha kitna hai? (replay-webhook test)",
          },
        },
      ],
    },
  ],
});

const signature =
  "sha256=" + createHmac("sha256", secret).update(body, "utf8").digest("hex");

async function send(label) {
  const res = await fetch(`${appUrl.replace(/\/$/, "")}/api/webhooks/meta`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Hub-Signature-256": signature,
    },
    body,
  });
  const json = await res.json().catch(() => ({}));
  console.log(`${label}: HTTP ${res.status}`, json);
  return json;
}

const first = await send("delivery #1");
const second = await send("delivery #2 (duplicate)");

if (first.received === 1 && second.received === 0) {
  console.log(
    `\n✅ Dedupe works: first delivery inserted 1 event, duplicate inserted 0.\n   comment_id: ${commentId}`,
  );
} else {
  console.log(
    `\n⚠️ Unexpected counts (received #1=${first.received}, #2=${second.received}).` +
      `\n   If the page id isn't connected, both are 0 — connect the page first.`,
  );
}
console.log(
  "Clean up the test row in Supabase:\n" +
    `  delete from comment_events where comment_id = '${commentId}';`,
);
