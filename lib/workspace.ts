import { createClient } from "@/lib/supabase/server";
import { settingsOf, type Workspace } from "@/lib/types";

/**
 * Current user's workspace (v1: one workspace per user), fetched through the
 * user-scoped client so RLS applies.
 */
export async function getCurrentWorkspace(): Promise<
  (Workspace & { resolvedSettings: ReturnType<typeof settingsOf> }) | null
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: workspace } = await supabase
    .from("workspaces")
    .select("*")
    .limit(1)
    .maybeSingle();

  if (!workspace) return null;
  return { ...workspace, resolvedSettings: settingsOf(workspace) };
}
