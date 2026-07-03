import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { log } from "@/lib/log";

/**
 * Bridges a Facebook identity into Supabase Auth.
 *
 * We deliberately do NOT use Supabase's built-in Facebook provider: a
 * Business-type Meta app needs the config_id login flow and long-lived token
 * custody, both handled by our own OAuth routes. Supabase Auth is used purely
 * as the user store + session layer (so RLS gets auth.uid()).
 */

export interface FbIdentity {
  id: string;
  name: string;
  email?: string;
}

function fallbackEmail(fbUserId: string): string {
  // Deterministic synthetic address for FB accounts without an email.
  return `fb_${fbUserId}@meta.local`;
}

export async function findOrCreateUserByFb(
  fb: FbIdentity,
): Promise<{ userId: string; email: string; created: boolean }> {
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("user_id")
    .eq("fb_user_id", fb.id)
    .maybeSingle();

  if (profile) {
    const { data: userRes } = await admin.auth.admin.getUserById(
      profile.user_id,
    );
    const email = userRes?.user?.email ?? fallbackEmail(fb.id);
    return { userId: profile.user_id, email, created: false };
  }

  const email = fb.email?.toLowerCase() ?? fallbackEmail(fb.id);

  const { data: createdUser, error: createErr } =
    await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { fb_user_id: fb.id, name: fb.name },
    });

  let userId: string;
  let effectiveEmail = email;
  if (createErr) {
    // Email already taken by a different FB identity (FB login is the only
    // way into this app, so this is a cross-account email reuse). Create a
    // separate account under the deterministic synthetic address.
    const synth = fallbackEmail(fb.id);
    const { data: retry, error: retryErr } = await admin.auth.admin.createUser(
      {
        email: synth,
        email_confirm: true,
        user_metadata: { fb_user_id: fb.id, name: fb.name },
      },
    );
    if (retryErr || !retry?.user) {
      throw new Error(`Could not create user: ${retryErr?.message}`);
    }
    userId = retry.user.id;
    effectiveEmail = synth;
  } else {
    userId = createdUser.user.id;
  }

  const { error: profileErr } = await admin.from("profiles").upsert(
    { user_id: userId, fb_user_id: fb.id, name: fb.name },
    { onConflict: "fb_user_id" },
  );
  if (profileErr) {
    log.error("profile upsert failed", { err: profileErr.message });
    throw new Error(profileErr.message);
  }

  return { userId, email: effectiveEmail, created: true };
}

/**
 * Creates a Supabase session for `email` and writes the auth cookies onto
 * `response`. Uses the admin magiclink → verifyOtp bridge (no email is sent;
 * generateLink only returns the token).
 */
export async function establishSession(
  email: string,
  request: NextRequest,
  response: NextResponse,
): Promise<void> {
  const admin = createAdminClient();

  const { data: linkData, error: linkErr } =
    await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new Error(`generateLink failed: ${linkErr?.message}`);
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const { error: otpErr } = await supabase.auth.verifyOtp({
    type: "email",
    token_hash: linkData.properties.hashed_token,
  });
  if (otpErr) throw new Error(`verifyOtp failed: ${otpErr.message}`);
}

/** Ensure the user has a workspace; returns its id. */
export async function ensureWorkspace(
  userId: string,
  workspaceName: string,
): Promise<string> {
  const admin = createAdminClient();

  const { data: membership } = await admin
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();

  if (membership) return membership.workspace_id;

  const { data: ws, error: wsErr } = await admin
    .from("workspaces")
    .insert({ name: workspaceName, owner_id: userId })
    .select("id")
    .single();
  if (wsErr || !ws) throw new Error(`workspace create failed: ${wsErr?.message}`);

  const { error: memberErr } = await admin
    .from("workspace_members")
    .insert({ workspace_id: ws.id, user_id: userId, role: "owner" });
  if (memberErr) throw new Error(`member insert failed: ${memberErr.message}`);

  return ws.id;
}
