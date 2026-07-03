import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl, env } from "@/lib/env";
import {
  debugToken,
  exchangeCodeForToken,
  getLongLivedUserToken,
  getMe,
  getPages,
} from "@/lib/meta/graph";
import {
  ensureWorkspace,
  establishSession,
  findOrCreateUserByFb,
} from "@/lib/auth/bridge";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptToken } from "@/lib/crypto";
import { log } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60;

function homeWithError(message: string): NextResponse {
  const url = new URL("/", appUrl());
  url.searchParams.set("error", message);
  return NextResponse.redirect(url);
}

function validState(request: NextRequest): boolean {
  const state = request.nextUrl.searchParams.get("state");
  const cookie = request.cookies.get("meta_oauth_state")?.value;
  if (!state || !cookie) return false;
  const [cookieState, cookieSig] = cookie.split(".", 2);
  if (cookieState !== state || !cookieSig) return false;
  const expected = createHmac("sha256", env().META_APP_SECRET)
    .update(cookieState)
    .digest("hex");
  const a = Buffer.from(cookieSig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  if (params.get("error")) {
    // User cancelled the dialog
    return homeWithError("facebook_login_cancelled");
  }
  const code = params.get("code");
  if (!code || !validState(request)) {
    return homeWithError("invalid_oauth_state");
  }

  try {
    const redirectUri = `${appUrl()}/api/meta/callback`;

    // 1. Tokens
    const shortToken = await exchangeCodeForToken(code, redirectUri);
    const { token: longToken, expiresIn } =
      await getLongLivedUserToken(shortToken);

    // 2. Identity + granted scopes
    const me = await getMe(longToken);
    const tokenInfo = await debugToken(longToken).catch(() => null);

    // 3. Supabase user + workspace
    const { userId, email } = await findOrCreateUserByFb(me);
    const workspaceId = await ensureWorkspace(
      userId,
      me.name ? `${me.name}'s workspace` : "My workspace",
    );

    // 4. Persist the connection (encrypted long-lived user token)
    const admin = createAdminClient();
    const expiresAt = tokenInfo?.expires_at
      ? new Date(tokenInfo.expires_at * 1000).toISOString()
      : new Date(Date.now() + (expiresIn ?? 60 * 24 * 3600) * 1000).toISOString();

    const { data: connection, error: connErr } = await admin
      .from("meta_connections")
      .upsert(
        {
          workspace_id: workspaceId,
          fb_user_id: me.id,
          fb_user_name: me.name,
          user_token_enc: encryptToken(longToken),
          token_expires_at: expiresAt,
          scopes: tokenInfo?.scopes ?? null,
          status: "active",
        },
        { onConflict: "workspace_id,fb_user_id" },
      )
      .select("id")
      .single();
    if (connErr || !connection) throw new Error(connErr?.message);

    // 5. Stage pages (disabled until the user picks them on /dashboard/connect)
    const pages = await getPages(longToken);
    let conflictCount = 0;

    for (const page of pages) {
      const row = {
        workspace_id: workspaceId,
        connection_id: connection.id,
        page_id: page.id,
        page_name: page.name,
        page_token_enc: encryptToken(page.access_token),
        ig_account_id: page.instagram_business_account?.id ?? null,
        ig_username: page.instagram_business_account?.username ?? null,
      };

      // Refresh token/name if the page already belongs to THIS workspace;
      // never steal a page connected to another workspace.
      const { data: existing } = await admin
        .from("connected_pages")
        .select("id, workspace_id")
        .eq("page_id", page.id)
        .maybeSingle();

      if (!existing) {
        const { error } = await admin.from("connected_pages").insert(row);
        if (error) {
          if (error.code === "23505") conflictCount++;
          else log.error("page insert failed", { err: error.message });
        }
      } else if (existing.workspace_id === workspaceId) {
        await admin
          .from("connected_pages")
          .update({
            connection_id: connection.id,
            page_name: page.name,
            page_token_enc: row.page_token_enc,
            ig_account_id: row.ig_account_id,
            ig_username: row.ig_username,
          })
          .eq("id", existing.id);
      } else {
        conflictCount++;
      }
    }

    // 6. Session + redirect
    const dest = new URL("/dashboard/connect", appUrl());
    if (conflictCount > 0) {
      dest.searchParams.set("conflicts", String(conflictCount));
    }
    const response = NextResponse.redirect(dest);
    response.cookies.delete("meta_oauth_state");
    await establishSession(email, request, response);
    return response;
  } catch (err) {
    log.error("meta oauth callback failed", {
      err: err instanceof Error ? err.message : String(err),
    });
    return homeWithError("facebook_connection_failed");
  }
}
