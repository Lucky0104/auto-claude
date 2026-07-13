# Security

## Token encryption at rest (`lib/crypto.ts`)

Meta user tokens and page tokens are encrypted with **AES-256-GCM** before they
touch the database. Format: `v1:` + base64(`iv[12] ‖ authTag[16] ‖ ciphertext`)
— a fresh random 12-byte IV per encryption, versioned for future key rotation.
The key comes from `TOKEN_ENCRYPTION_KEY` and is validated to decode to **exactly
32 bytes** (a 32-*character* base64 string is only 24 bytes — the validation
catches that class of misconfiguration at startup rather than at first decrypt).

- Tokens are decrypted only server-side, at the moment of a Graph call.
- Deauthorize and data-deletion callbacks **null the ciphertext**, so a revoked
  grant leaves no token material at rest.
- GCM's auth tag means a tampered or truncated ciphertext fails closed (throws)
  rather than decrypting to garbage — covered by `tests/crypto.test.ts`.

## Tenant isolation (Row Level Security)

Isolation is enforced by Postgres, not application code. Every workspace-scoped
table has RLS enabled and gates member access on
`is_member(workspace_id)` (a `security definer` helper). Reads/updates use the
RLS-scoped Supabase client; ingestion writes use the service-role client (which
bypasses RLS) — there are deliberately **no INSERT/DELETE policies**, so a
mis-wired insert on the RLS client fails instead of leaking. Cross-tenant page
theft is structurally prevented by the global `UNIQUE` on `connected_pages.page_id`.
See [DATABASE.md](./DATABASE.md#row-level-security).

## Webhook & signed-request validation

- **Webhook deliveries** are verified with a constant-time HMAC-SHA256 over the
  **raw** request body against `X-Hub-Signature-256` *before* JSON parsing
  (`lib/meta/webhook.ts`).
- **Deauthorize / data-deletion** callbacks verify Meta's `signed_request` HMAC
  with `timingSafeEqual` (`lib/meta/signed-request.ts`).
- **Graph calls** include `appsecret_proof` (HMAC of the token with the app
  secret), so a stolen token alone can't be used against the Graph API from
  outside the app's server.

## CSRF (OAuth)

The OAuth start route mints a random `state`, HMAC-signs it, and mirrors it in an
httpOnly/secure/SameSite=Lax cookie scoped to `/api/meta` with a 600s TTL. The
callback verifies the returned `state` against the cookie with `timingSafeEqual`
before doing anything else. `redirect_uri` is derived server-side from `appUrl()`,
so there is no open-redirect surface.

## Rate limiting

Per-page reply throttling is enforced in-database at claim time
(`max_replies_per_page_per_min`, default 10; overflow drains via the sweeper).
Reply-side Graph throttling (codes 4/17/32/613) is treated as a provable no-op
and requeued rather than dead-ended. Cron job endpoints are gated by a shared
secret; the dashboard is gated by session middleware.

## Audit logging

Every dashboard mutation writes an `audit_logs` row (actor, action, target,
metadata) via `lib/audit.ts` — connect/disconnect/toggle/settings/sheet. Raw
webhook deliveries (including rejected signatures) are recorded in
`webhook_events`. Both are best-effort: a failed audit write never blocks the
operation it describes.

## Data deletion / GDPR posture

The Meta data-deletion callback nulls all token material, disables and
unsubscribes the user's pages, **anonymizes commenter-identifying content**
(`commenter_name`, `message`, `raw`) on those pages' stored events, and persists
a confirmation code that the status endpoint can verify. The privacy policy page
documents encryption, the classifier's use of Claude, and the data-deletion
callback.

## Secret management

- Application secrets live in Vercel environment variables (see
  [DEPLOYMENT.md](./DEPLOYMENT.md)); `.env.example` documents every one with safe
  placeholders and is the only `.env*` file committed.
- The cron shared secret (`JOBS_SECRET`) and app URL live in **Supabase Vault**;
  the pg_cron commands read them at runtime, so rotating the secret is a single
  vault update, not a redeploy.
- `env.ts` validates all required variables lazily via Zod, producing a clear
  "missing/invalid variables" error while still letting `next build` succeed
  without secrets present.

## Known limitations (tracked in ROADMAP)

- Language detection is LLM-prompt-based with no deterministic script-detection
  cross-check.
- Token encryption supports a single key version; multi-key rotation would need
  a resolver (the versioned format is already in place).
- Long-lived tokens are health-checked daily but not auto-refreshed.
