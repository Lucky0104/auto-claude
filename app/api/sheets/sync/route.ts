import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncWorkspaceSheet } from "@/lib/sheets/sync";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Manual "Sync now" — member-authenticated, light rate limit. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const { workspaceId } = (await request.json().catch(() => ({}))) as {
    workspaceId?: string;
  };
  if (!workspaceId) {
    return NextResponse.json({ error: "workspaceId required" }, { status: 400 });
  }

  // RLS check: user must be a member (select through the user-scoped client)
  const { data: workspace } = await supabase
    .from("workspaces")
    .select("id, sheet_synced_at")
    .eq("id", workspaceId)
    .maybeSingle();
  if (!workspace) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  // Rate limit: at most one manual sync per 30s
  if (
    workspace.sheet_synced_at &&
    Date.now() - new Date(workspace.sheet_synced_at).getTime() < 30_000
  ) {
    return NextResponse.json(
      { error: "synced very recently — try again in a moment" },
      { status: 429 },
    );
  }

  const result = await syncWorkspaceSheet(workspaceId, { force: true });
  return NextResponse.json(result, {
    status: result.status === "error" ? 422 : 200,
  });
}
