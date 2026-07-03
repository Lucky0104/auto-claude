import { z } from "zod";

/**
 * Server-side environment access, validated lazily so that `next build`
 * succeeds without secrets present. Call sites always go through `env()`.
 */
const schema = z.object({
  META_APP_ID: z.string().min(1),
  META_APP_SECRET: z.string().min(1),
  META_VERIFY_TOKEN: z.string().min(1),
  META_CONFIG_ID: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v23.0"),

  ANTHROPIC_API_KEY: z.string().min(1),

  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  /** 32 bytes, base64 — AES-256-GCM key for tokens at rest. */
  TOKEN_ENCRYPTION_KEY: z.string().min(32),
  /** Shared secret for pg_cron/pg_net → /api/jobs/* calls. */
  JOBS_SECRET: z.string().min(16),

  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().email().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().optional(),

  NEXT_PUBLIC_APP_URL: z.string().url(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const missing = parsed.error.issues
        .map((i) => i.path.join("."))
        .join(", ");
      throw new Error(`Invalid/missing environment variables: ${missing}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/**
 * Best-effort public app URL that also works on Vercel previews.
 * Any trailing slash is stripped so callers can safely do
 * `${appUrl()}/path` without producing a `//path` double slash — a
 * malformed OAuth redirect_uri that Facebook rejects.
 */
export function appUrl(): string {
  let raw = "http://localhost:3000";
  if (process.env.NEXT_PUBLIC_APP_URL) {
    raw = process.env.NEXT_PUBLIC_APP_URL;
  } else if (process.env.VERCEL_URL) {
    raw = `https://${process.env.VERCEL_URL}`;
  }
  return raw.replace(/\/+$/, "");
}
