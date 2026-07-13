import { z } from "zod";

/**
 * Length in bytes of a base64-decoded string. Used to validate that
 * TOKEN_ENCRYPTION_KEY is a real 32-byte AES-256 key — `z.string().min(32)`
 * only counts characters, and a 32-char base64 string decodes to 24 bytes.
 */
function decodedByteLength(b64: string): number {
  try {
    return Buffer.from(b64, "base64").length;
  } catch {
    return -1;
  }
}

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
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .refine((v) => decodedByteLength(v) === 32, {
      message:
        "TOKEN_ENCRYPTION_KEY must be exactly 32 bytes, base64-encoded (e.g. `openssl rand -base64 32`)",
    }),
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

/** Best-effort public app URL that also works on Vercel previews. */
export function appUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}
