export const runtime = "nodejs";
import { NextResponse } from "next/server";

const REQUIRED = [
  "META_APP_ID",
  "META_APP_SECRET",
  "META_VERIFY_TOKEN",
  "ANTHROPIC_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TOKEN_ENCRYPTION_KEY",
  "JOBS_SECRET",
  "NEXT_PUBLIC_APP_URL",
];

export function GET() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  const present = REQUIRED.filter((k) => !!process.env[k]);
  return NextResponse.json({ missing, present, ok: missing.length === 0 });
}
