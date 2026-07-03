import { describe, expect, it } from "vitest";
import { parseWebhook } from "@/lib/meta/webhook";

const PAGE_ID = "111222333";
const IG_ID = "17841400000000";

describe("parseWebhook — Facebook feed", () => {
  const fbComment = (overrides: Record<string, unknown> = {}) => ({
    object: "page",
    entry: [
      {
        id: PAGE_ID,
        time: 1,
        changes: [
          {
            field: "feed",
            value: {
              item: "comment",
              verb: "add",
              comment_id: `${PAGE_ID}_888`,
              post_id: `${PAGE_ID}_777`,
              parent_id: `${PAGE_ID}_777`,
              from: { id: "user1", name: "Priya Sharma" },
              message: "IVF ka kharcha kitna hai?",
              ...overrides,
            },
          },
        ],
      },
    ],
  });

  it("extracts a top-level visitor comment", () => {
    const out = parseWebhook(fbComment());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      platform: "facebook",
      accountId: PAGE_ID,
      commentId: `${PAGE_ID}_888`,
      parentCommentId: null,
      commenterName: "Priya Sharma",
    });
  });

  it("drops the page's own comments (echo/loop prevention)", () => {
    const out = parseWebhook(
      fbComment({ from: { id: PAGE_ID, name: "Crysta IVF" } }),
    );
    expect(out).toHaveLength(0);
  });

  it("keeps comments with missing from (privacy-restricted user)", () => {
    const body = fbComment();
    delete (
      body.entry[0].changes[0].value as unknown as Record<string, unknown>
    ).from;
    const out = parseWebhook(body);
    expect(out).toHaveLength(1);
    expect(out[0].commenterId).toBeNull();
  });

  it("marks nested replies via parentCommentId", () => {
    const out = parseWebhook(fbComment({ parent_id: `${PAGE_ID}_555` }));
    expect(out[0].parentCommentId).toBe(`${PAGE_ID}_555`);
  });

  it("ignores edits, deletes, and non-comment items", () => {
    expect(parseWebhook(fbComment({ verb: "edited" }))).toHaveLength(0);
    expect(parseWebhook(fbComment({ verb: "remove" }))).toHaveLength(0);
    expect(parseWebhook(fbComment({ item: "reaction" }))).toHaveLength(0);
  });

  it("handles batched entries", () => {
    const a = fbComment();
    const b = fbComment({ comment_id: `${PAGE_ID}_999` });
    const body = {
      object: "page",
      entry: [...a.entry, ...b.entry],
    };
    expect(parseWebhook(body)).toHaveLength(2);
  });
});

describe("parseWebhook — Instagram comments", () => {
  const igComment = (overrides: Record<string, unknown> = {}) => ({
    object: "instagram",
    entry: [
      {
        id: IG_ID,
        time: 1,
        changes: [
          {
            field: "comments",
            value: {
              id: "1790000001",
              text: "Cost kitna hoga?",
              from: { id: "iguser1", username: "priya_sharma92" },
              media: { id: "media123" },
              ...overrides,
            },
          },
        ],
      },
    ],
  });

  it("extracts an IG comment", () => {
    const out = parseWebhook(igComment());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      platform: "instagram",
      accountId: IG_ID,
      commentId: "1790000001",
      postId: "media123",
      commenterName: "priya_sharma92",
    });
  });

  it("drops the IG account's own comments (echo)", () => {
    const out = parseWebhook(
      igComment({ from: { id: IG_ID, username: "crystaivf" } }),
    );
    expect(out).toHaveLength(0);
  });

  it("marks IG replies via parent_id", () => {
    const out = parseWebhook(igComment({ parent_id: "1780000000" }));
    expect(out[0].parentCommentId).toBe("1780000000");
  });
});
