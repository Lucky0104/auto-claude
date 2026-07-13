import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import pLimit from "p-limit";
import { isAuthorizedJob } from "@/lib/jobs/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncWorkspaceSheet } from "@/lib/sheets/sync";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Hourly: re-sync every workspace whose sheet hasn't synced in ~55 min. */
export async function POST(request: NextRequest) {
  if (!isAuthorizedJob(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  after(async () => {
    try {
      const admin = createAdminClient();
      const cutoff = new Date(Date.now() - 55 * 60_000).toISOString();
      const { data: workspaces } = await admin
        .from("workspaces")
        .select("id")
        .not("sheet_id", "is", null)
        .or(`sheet_synced_at.is.null,sheet_synced_at.lt.${cutoff}`);

      const limit = pLimit(5);
      await Promise.all(
        (workspaces ?? []).map((ws) =>
          limit(async () => {
            const result = await syncWorkspaceSheet(ws.id);
            if (result.status === "error") {
              log.warn("scheduled sheet sync failed", {
                workspaceId: ws.id,
                err: result.error,
              });
            }
          }),
        ),
      );
    } catch (err) {
      log.error("sync-sheets crashed", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return NextResponse.json({ ok: true }, { status: 202 });
}

export const GET = POST;
