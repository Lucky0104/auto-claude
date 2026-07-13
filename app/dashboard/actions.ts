"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import { subscribePageApp, unsubscribePageApp } from "@/lib/meta/graph";
import { syncWorkspaceSheet } from "@/lib/sheets/sync";
import { parseSheetId } from "@/lib/utils";
import { recordAudit } from "@/lib/audit";
import { log } from "@/lib/log";

/**
 * All dashboard mutations. Membership is verified with the user-scoped
 * client (RLS); privileged steps (tokens, Graph calls) then use the admin
 * client on rows we have proven the user can see.
 */

async function requireMemberPage(pageId: string) {
  const supabase = await createClient();
  const { data: page } = await supabase
    .from("connected_pages")
    .select("id, page_id, workspace_id")
    .eq("id", pageId)
    .maybeSingle();
  if (!page) throw new Error("Page not found");
  return page;
}

async function requireMemberWorkspace(workspaceId: string) {
  const supabase = await createClient();
  const { data: workspace } = await supabase
    .from("workspaces")
    .select("id, settings, sheet_id")
    .eq("id", workspaceId)
    .maybeSingle();
  if (!workspace) throw new Error("Workspace not found");
  return workspace;
}

/** Current authenticated user id (for audit attribution), or null. */
async function actorId(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/** Connect selected staged pages: subscribe webhooks + enable automation. */
export async function connectPages(formData: FormData) {
  const pageIds = formData.getAll("pageIds").map(String);
  if (pageIds.length === 0) return;

  const admin = createAdminClient();

  for (const id of pageIds) {
    const page = await requireMemberPage(id);
    const { data: full } = await admin
      .from("connected_pages")
      .select("page_id, page_token_enc, ig_account_id")
      .eq("id", page.id)
      .single();
    if (!full?.page_token_enc) continue;

    try {
      await subscribePageApp(full.page_id, decryptToken(full.page_token_enc));
      await admin
        .from("connected_pages")
        .update({
          webhook_subscribed: true,
          fb_enabled: true,
          ig_enabled: Boolean(full.ig_account_id),
        })
        .eq("id", page.id);
      await recordAudit({
        workspaceId: page.workspace_id,
        actorUserId: await actorId(),
        action: "page.connect",
        target: full.page_id,
      });
    } catch (err) {
      log.error("subscribe failed", {
        pageId: full.page_id,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  revalidatePath("/dashboard");
}

export async function togglePage(
  pageId: string,
  field: "fb_enabled" | "ig_enabled",
  value: boolean,
) {
  const page = await requireMemberPage(pageId);
  const supabase = await createClient();
  await supabase
    .from("connected_pages")
    .update({ [field]: value })
    .eq("id", page.id);
  await recordAudit({
    workspaceId: page.workspace_id,
    actorUserId: await actorId(),
    action: "page.toggle",
    target: page.page_id,
    metadata: { field, value },
  });
  revalidatePath("/dashboard");
}

/** Disconnect: unsubscribe the app from the page + disable automation. */
export async function disconnectPage(formData: FormData) {
  const id = String(formData.get("pageId") ?? "");
  const page = await requireMemberPage(id);

  const admin = createAdminClient();
  const { data: full } = await admin
    .from("connected_pages")
    .select("page_id, page_token_enc")
    .eq("id", page.id)
    .single();

  if (full?.page_token_enc) {
    try {
      await unsubscribePageApp(full.page_id, decryptToken(full.page_token_enc));
    } catch (err) {
      log.warn("unsubscribe failed", {
        pageId: full.page_id,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await admin
    .from("connected_pages")
    .update({ fb_enabled: false, ig_enabled: false, webhook_subscribed: false })
    .eq("id", page.id);

  await recordAudit({
    workspaceId: page.workspace_id,
    actorUserId: await actorId(),
    action: "page.disconnect",
    target: page.page_id,
  });

  revalidatePath("/dashboard");
}

export async function updateSettings(formData: FormData) {
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const workspace = await requireMemberWorkspace(workspaceId);

  const current = (workspace.settings ?? {}) as Record<string, unknown>;
  const next = {
    ...current,
    paused: formData.get("paused") === "on",
    confidence_threshold: Math.min(
      1,
      Math.max(0, Number(formData.get("confidence_threshold") ?? 0.6)),
    ),
    max_replies_per_page_per_min: Math.min(
      60,
      Math.max(1, Number(formData.get("max_replies_per_page_per_min") ?? 10)),
    ),
    default_language: String(formData.get("default_language") || "english"),
  };

  const supabase = await createClient();
  await supabase
    .from("workspaces")
    .update({ settings: next })
    .eq("id", workspace.id);

  await recordAudit({
    workspaceId: workspace.id,
    actorUserId: await actorId(),
    action: "settings.update",
    metadata: next,
  });

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard");
}

export async function setSheetId(formData: FormData) {
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const workspace = await requireMemberWorkspace(workspaceId);

  const sheetInput = String(formData.get("sheetId") ?? "");
  const sheetId = parseSheetId(sheetInput);
  if (!sheetId) throw new Error("Could not parse a Google Sheet ID from input");

  const supabase = await createClient();
  await supabase
    .from("workspaces")
    .update({ sheet_id: sheetId, sheet_hash: null })
    .eq("id", workspace.id);

  // First sync immediately (force → ignores hash)
  await syncWorkspaceSheet(workspace.id, { force: true });

  await recordAudit({
    workspaceId: workspace.id,
    actorUserId: await actorId(),
    action: "sheet.set",
    target: sheetId,
  });

  revalidatePath("/dashboard/templates");
  revalidatePath("/dashboard/settings");
}

export async function syncSheetNow(formData: FormData) {
  const workspaceId = String(formData.get("workspaceId") ?? "");
  const workspace = await requireMemberWorkspace(workspaceId);
  await syncWorkspaceSheet(workspace.id, { force: true });
  revalidatePath("/dashboard/templates");
}

/**
 * Manual retry for failed / needs_review events. The operator confirms in
 * the UI that no reply exists on the post before triggering this.
 */
export async function retryEvent(formData: FormData) {
  const eventId = Number(formData.get("eventId"));
  if (!Number.isFinite(eventId)) return;

  const supabase = await createClient();
  const { data: event } = await supabase
    .from("comment_events")
    .select("id, status")
    .eq("id", eventId)
    .maybeSingle();
  if (!event) throw new Error("Event not found");
  if (!["failed", "needs_review", "skipped"].includes(event.status)) return;

  const admin = createAdminClient();
  await admin
    .from("comment_events")
    .update({
      status: "received",
      claimed_at: null,
      attempts: 0,
      error: null,
      skip_reason: null,
    })
    .eq("id", eventId);

  revalidatePath("/dashboard/activity");
}
