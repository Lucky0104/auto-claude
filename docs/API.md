# API Endpoints

All routes are Next.js App Router route handlers (`runtime = "nodejs"`). There
is no public REST API for tenant data — the dashboard reads via RSC and mutates
via Server Actions (last section). The HTTP endpoints below are the integration
surface for Meta and for the cron scheduler.

## Meta OAuth & lifecycle

### `GET /api/meta/login`
Starts "Login with Facebook". Generates a random `state`, HMAC-signs it with
`META_APP_SECRET`, sets it in an httpOnly/secure/SameSite=Lax cookie (`path=/api/meta`,
600s), and 302-redirects to the Meta OAuth dialog. Uses `config_id` (Facebook
Login for Business) when `META_CONFIG_ID` is set, else the raw scope list.
**Auth:** none (entry point). **CSRF:** signed-state + cookie.

### `GET /api/meta/callback`
OAuth redirect target. Verifies `state` against the cookie (constant-time),
exchanges `code` → short → long-lived token, fetches `/me` + `debug_token`,
creates/find the Supabase user + workspace, upserts `meta_connections` (encrypted
token), stages `connected_pages` (encrypted page tokens, disabled), establishes a
session, and redirects to `/dashboard/connect`. On any error redirects to `/?error=…`.
**Auth:** signed-state. **maxDuration:** 60s.

### `POST /api/meta/deauthorize`
Meta deauthorize callback (fired when a user removes the app). Verifies the
`signed_request`, marks the user's connections `revoked` and **nulls their token
ciphertext**, and disables + unsubscribes their pages. **Auth:** `signed_request` HMAC.

### `POST /api/meta/data-deletion`
Meta data-deletion callback (required for Live apps). Verifies the
`signed_request`, nulls all tokens, disables/unsubscribes pages, **anonymizes
commenter PII** (`commenter_name`/`message`/`raw`) on the user's pages, persists
a `data_deletion_requests` row, and returns `{ url, confirmation_code }` where
`url` points at the status endpoint below. **Auth:** `signed_request` HMAC.

### `GET /api/meta/data-deletion/status?code=<code>`
Looks up a deletion request by confirmation code so Meta/the user can verify it
completed. Returns `{ status, confirmation_code, completed_at, pages_affected }`
or 404. **Auth:** possession of the opaque code.

## Webhooks

### `GET /api/webhooks/meta`
Meta verification handshake. Returns `hub.challenge` when
`hub.verify_token === META_VERIFY_TOKEN`, else 403. **Auth:** verify token.

### `POST /api/webhooks/meta`
Comment delivery. Verifies `X-Hub-Signature-256` (constant-time HMAC over the raw
body), writes a `webhook_events` ledger row, parses the payload (dropping
edits/deletes and the page's/IG account's own-comment echoes), resolves
account→workspace (dropping unmapped accounts), dedupe-upserts into
`comment_events`, ACKs `200` fast, then processes the new ids in `after()`.
Returns `403` on bad signature, `500` on insert failure (Meta redelivers; dedupe
makes that safe). **Auth:** app-secret HMAC signature. **maxDuration:** 60s.

## Jobs (cron → Vercel)

All three require the `x-jobs-secret` header to equal `JOBS_SECRET` (else 401),
run their real work in `after()`, and return fast. `GET` is aliased to `POST` for
cron convenience.

### `POST /api/jobs/process-pending` — every minute
`sweep_comment_events()` then `claim_comment_events()` → `processEvents()`.

### `POST /api/jobs/sync-sheets` — hourly (minute 7)
Re-syncs every workspace whose sheet hasn't synced in ~55 min, fanned out with
`p-limit(5)`.

### `POST /api/jobs/check-tokens` — daily (21:30 UTC)
Validates each non-revoked connection's token via `debug_token`, setting status
`active`/`expiring`(<10 days)/`invalid`, fanned out with `p-limit(5)`.

### `POST /api/sheets/sync`
On-demand sheet sync for the current workspace (used by the dashboard). **Auth:**
session (RLS).

## Server Actions (`app/dashboard/actions.ts`)

Not HTTP endpoints — invoked from the dashboard. Each verifies membership with
the RLS client first, performs privileged steps (tokens, Graph calls) with the
admin client on the proven row, and records an `audit_logs` entry.

| Action | Effect |
| --- | --- |
| `connectPages(formData)` | Subscribe selected staged pages' webhooks, enable automation |
| `togglePage(pageId, field, value)` | Flip `fb_enabled`/`ig_enabled` |
| `disconnectPage(formData)` | Unsubscribe + disable a page |
| `updateSettings(formData)` | Update workspace `settings` (pause, threshold, cap, default language) |
| `setSheetId(formData)` | Set the Google Sheet id/URL + first forced sync |
| `syncSheetNow(formData)` | Force a re-sync |
| `retryEvent(formData)` | Requeue a `failed`/`needs_review`/`skipped` event (operator confirms no reply exists) |

## Graph API calls the platform makes (outbound)

Via `lib/meta/graph.ts`, pinned to `META_GRAPH_VERSION`, all token-bearing calls
include `appsecret_proof`:

- `/oauth/access_token` — code exchange + long-lived exchange
- `/me`, `/debug_token` — identity + token introspection
- `/me/accounts` — pages + linked IG accounts (paginated)
- `/{page-id}/subscribed_apps` — subscribe/unsubscribe webhooks (field `feed`)
- `/{comment-id}/comments` (FB) and `/{comment-id}/replies` (IG) — post replies
