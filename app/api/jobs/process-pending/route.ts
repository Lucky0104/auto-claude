import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { isAuthorizedJob } from "@/lib/jobs/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { processEvents } from "@/lib/pipeline/process";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Minutely sweeper (pg_cron → here). Requeues stuck rows, expires stale
 * ones, then claims + processes a batch. Responds fast; the heavy work runs
 * in after() so a pg_net timeout can't kill it mid-flight.
 */
export async function POST(request: NextRequest) {
  if (!isAuthorizedJob(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  after(async () => {
    try {
      const admin = createAdminClient();
      const { data: swept, error } = await admin.rpc("sweep_comment_events");
      if (error) log.error("sweep failed", { err: error.message });
      else if (swept?.[0]) {
        const s = swept[0] as {
          requeued: number;
          needs_review: number;
          expired: number;
        };
        if (s.requeued || s.needs_review || s.expired) {
          log.info("sweep", s);
        }
      }

      const counts = await processEvents();
      if (counts.claimed > 0) log.info("processed pending", counts);
    } catch (err) {
      log.error("process-pending crashed", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return NextResponse.json({ ok: true }, { status: 202 });
}

export const GET = POST;
