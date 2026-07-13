import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/**
 * Meta Data Deletion status URL. Meta (and the user) can confirm a deletion
 * request completed by presenting the confirmation code returned by the
 * data-deletion callback.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.json(
      { status: "error", message: "missing confirmation code" },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("data_deletion_requests")
    .select("confirmation_code, created_at, pages_affected")
    .eq("confirmation_code", code)
    .maybeSingle();

  if (!data) {
    return NextResponse.json(
      { status: "not_found", confirmation_code: code },
      { status: 404 },
    );
  }

  return NextResponse.json({
    status: "completed",
    confirmation_code: data.confirmation_code,
    completed_at: data.created_at,
    pages_affected: data.pages_affected,
  });
}
