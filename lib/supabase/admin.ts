import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Service-role client — bypasses RLS. Server-only: webhook ingestion, jobs,
 * OAuth callback, auth bridge. NEVER import from client components.
 */
export function createAdminClient() {
  const e = env();
  return createSupabaseClient(
    e.NEXT_PUBLIC_SUPABASE_URL,
    e.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
}
