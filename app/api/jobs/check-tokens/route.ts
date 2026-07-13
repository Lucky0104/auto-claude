import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import pLimit from "p-limit";
import { isAuthorizedJob } from "@/lib/jobs/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import { debugToken } from "@/lib/meta/graph";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60;

const EXPIRING_WINDOW_DAYS = 10;

/**
 * Daily: validate each connection's long-lived user token via debug_token.
 * expiring (<10 days) / invalid states drive the dashboard's
 * "Reconnect Facebook" banner.
 */
export async function POST(request: NextRequest) {
  if (!isAuthorizedJob(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  after(async () => {
    try {
      const admin = createAdminClient();
      const { data: connections } = await admin
        .from("meta_connections")
        .select("id, user_token_enc, status")
        .neq("status", "revoked")
        .not("user_token_enc", "is", null);

      const limit = pLimit(5);
      await Promise.all(
        (connections ?? []).map((conn) =>
          limit(async () => {
            try {
              const token = decryptToken(conn.user_token_enc!);
              const info = await debugToken(token);

              let status = "active";
              let expiresAt: string | null = null;
              if (!info.is_valid) {
                status = "invalid";
              } else if (info.expires_at) {
                expiresAt = new Date(info.expires_at * 1000).toISOString();
                const daysLeft =
                  (info.expires_at * 1000 - Date.now()) / 86_400_000;
                if (daysLeft < EXPIRING_WINDOW_DAYS) status = "expiring";
              }

              await admin
                .from("meta_connections")
                .update({
                  status,
                  ...(expiresAt ? { token_expires_at: expiresAt } : {}),
                })
                .eq("id", conn.id);
            } catch (err) {
              log.warn("token check failed", {
                connectionId: conn.id,
                err: err instanceof Error ? err.message : String(err),
              });
              await admin
                .from("meta_connections")
                .update({ status: "invalid" })
                .eq("id", conn.id);
            }
          }),
        ),
      );
    } catch (err) {
      log.error("check-tokens crashed", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return NextResponse.json({ ok: true }, { status: 202 });
}

export const GET = POST;
