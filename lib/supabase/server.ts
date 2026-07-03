import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * User-scoped Supabase client for Server Components and Server Actions.
 * RLS applies. Cookie writes are no-ops in Server Components (session refresh
 * happens in proxy.ts); they work in Server Actions and Route Handlers.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component — safe to ignore, proxy.ts
            // refreshes sessions.
          }
        },
      },
    },
  );
}
