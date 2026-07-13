import { describe, expect, it } from "vitest";
import { GraphError } from "@/lib/meta/graph";

/**
 * GraphError classification drives the reply-side retry decision in
 * lib/pipeline/process.ts: rate-limited (request rejected pre-execution) is
 * safe to requeue; auth errors invalidate the connection; a 5xx may have
 * landed the reply and must go to needs_review.
 */
describe("GraphError.isRateLimited", () => {
  for (const code of [4, 17, 32, 613]) {
    it(`treats throttle code ${code} as rate-limited (safe to requeue)`, () => {
      expect(new GraphError("throttled", { code }).isRateLimited).toBe(true);
    });
  }

  it("does NOT treat a 5xx as rate-limited (the reply may have landed)", () => {
    expect(new GraphError("server error", { status: 500 }).isRateLimited).toBe(
      false,
    );
  });

  it("does NOT treat an auth error as rate-limited", () => {
    expect(new GraphError("bad token", { code: 190 }).isRateLimited).toBe(false);
  });
});

describe("GraphError.isAuthError", () => {
  it("flags 190 and 102 as auth errors", () => {
    expect(new GraphError("expired", { code: 190 }).isAuthError).toBe(true);
    expect(new GraphError("session", { code: 102 }).isAuthError).toBe(true);
  });

  it("does not flag a throttle code as an auth error", () => {
    expect(new GraphError("throttled", { code: 4 }).isAuthError).toBe(false);
  });
});
