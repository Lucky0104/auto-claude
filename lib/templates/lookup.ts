import type { SupabaseClient } from "@supabase/supabase-js";
import type { ResponseTemplate } from "@/lib/types";

/**
 * Finds the reply body for (workspace, query type, language).
 * Fallback chain: exact → workspace default language → english → any active
 * row for the type. Returns null when the type has no active templates.
 */
export async function lookupTemplate(
  db: SupabaseClient,
  workspaceId: string,
  queryTypeKey: string,
  languageKey: string,
  defaultLanguage: string,
): Promise<Pick<ResponseTemplate, "body" | "language_key"> | null> {
  const { data: rows } = await db
    .from("response_templates")
    .select("body, language_key")
    .eq("workspace_id", workspaceId)
    .eq("query_type_key", queryTypeKey)
    .eq("is_active", true);

  if (!rows || rows.length === 0) return null;

  const byLang = new Map(rows.map((r) => [r.language_key, r]));
  return (
    byLang.get(languageKey) ??
    byLang.get(defaultLanguage) ??
    byLang.get("english") ??
    rows[0]
  );
}
