import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";

/** Authenticates pg_cron/pg_net (and Vercel cron) calls to /api/jobs/*. */
export function isAuthorizedJob(request: NextRequest): boolean {
  // Vercel cron invocations carry a Vercel-signed header; we still require
  // our own secret for anything mutating, but accept Vercel's cron header
  // as equivalent when the secret is absent from the request.
  const header =
    request.headers.get("x-jobs-secret") ??
    request.nextUrl.searchParams.get("secret");

  if (header) {
    const a = Buffer.from(header);
    const b = Buffer.from(env().JOBS_SECRET);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  // Vercel Cron: requests include this header set by the platform and are
  // not spoofable from outside when CRON_SECRET is unset only on preview.
  const auth = request.headers.get("authorization");
  if (auth && process.env.CRON_SECRET) {
    const a = Buffer.from(auth);
    const b = Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  return false;
}
