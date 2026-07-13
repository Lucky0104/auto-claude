# Deployment

Deploys to **Vercel** (Next.js) + **Supabase** (Postgres/Auth/cron), with a
verified Meta Business app and a Google service account. No other infrastructure.

## Environment variables

Copy `.env.example` and fill it in. Complete list (validated by `lib/env.ts`):

| Variable | Required | Notes |
| --- | --- | --- |
| `META_APP_ID` | ✅ | Meta app → Basic |
| `META_APP_SECRET` | ✅ | Meta app → Basic |
| `META_VERIFY_TOKEN` | ✅ | Any random string; also entered in Meta → Webhooks |
| `META_CONFIG_ID` | — | Facebook Login for Business configuration id |
| `META_GRAPH_VERSION` | — | Defaults to `v23.0` |
| `ANTHROPIC_API_KEY` | ✅ | Classifier |
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | Supabase → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | Supabase → API |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Server-only; bypasses RLS |
| `TOKEN_ENCRYPTION_KEY` | ✅ | **Exactly 32 bytes base64** — `openssl rand -base64 32` |
| `JOBS_SECRET` | ✅ | Shared secret for `/api/jobs/*`; min 16 chars |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | — | Sheet reads |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | — | Keep the literal `\n` escapes |
| `NEXT_PUBLIC_APP_URL` | ✅ | Public base URL (falls back to `VERCEL_URL`) |

## 1. Meta App Dashboard (verified Business app, Live mode)

1. **App Review → Permissions:** Advanced Access for all 8:
   `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`,
   `pages_manage_metadata`, `pages_manage_engagement`, `instagram_basic`,
   `instagram_manage_comments`, `business_management`.
2. **Products:** add *Facebook Login for Business*, *Webhooks*, *Instagram*.
3. *Facebook Login for Business → Configurations:* create one (User access
   token, the 8 scopes) → copy its id into `META_CONFIG_ID`.
4. *Facebook Login → Settings → Valid OAuth Redirect URIs:*
   `https://<domain>/api/meta/callback`.
5. *App Settings → Basic:* Privacy Policy URL `https://<domain>/privacy`, Data
   Deletion Callback `https://<domain>/api/meta/data-deletion`, (optional)
   Deauthorize Callback `https://<domain>/api/meta/deauthorize`.
6. **After first deploy — Products → Webhooks:**
   - Object **Page**: callback `https://<domain>/api/webhooks/meta`, verify token
     = `META_VERIFY_TOKEN`, subscribe field **feed**.
   - Object **Instagram**: same callback, subscribe field **comments**.

## 2. Google service account

1. Google Cloud → new project → enable **Google Sheets API**.
2. Create a service account → JSON key.
3. Put `client_email` / `private_key` into the env vars.
4. Share each tenant's response sheet with the `client_email` as **Viewer**.

Sheet layout: row 1 = `Query Type | <Language 1> | <Language 2> | …`; each
following row = one query type with a full reply per language. `[Name]`/`[City]`
(and Hindi/Bengali/Marathi equivalents) are filled per-comment when possible.

## 3. Supabase

1. Create a project (region `ap-south-1` recommended for India).
2. Database → Extensions: enable **pgcrypto**, **pg_cron**, **pg_net**.
3. Run migrations in order: `0001_init.sql`, `0002_claim_fn.sql`,
   `0004_observability.sql`, then `0003_cron.sql` **after** replacing
   `__APP_URL__` and `__JOBS_SECRET__` with your real values (the latter must
   equal the `JOBS_SECRET` env var). 0003 stores both in Vault so future
   rotations are a single vault update.

## 4. Vercel

Import the repo (framework: Next.js), set the env vars above, deploy, then finish
Meta step 6. `vercel.json` also declares two Vercel Cron jobs (`sync-sheets`,
`check-tokens`) as a belt-and-suspenders alongside pg_cron.

## Production strategy & scaling

**Current ceilings (documented honestly):**

- The webhook fast-path (verify → dedupe → 200) is O(1) per delivery and scales
  horizontally with Vercel. The `after()` processing and the minutely sweeper
  share the work; the sweeper is the durable backstop.
- `sync-sheets` and `check-tokens` fan out across tenants with `p-limit(5)`
  inside a 60s function budget. At thousands of tenants this becomes the first
  scaling limit — the fix is a continuation cursor (process N tenants per tick)
  rather than all-in-one-invocation.
- The classifier is one Claude call per comment. The static system block is
  cached (`cache_control`), reducing per-comment token cost once the prefix
  exceeds Haiku's 4096-token cache minimum.

**Verifying "never reply twice" in production:**

```bash
META_APP_SECRET=... node scripts/replay-webhook.mjs https://<domain> <page-id>
```

Sends the identical signed webhook twice; the second must insert 0 events. Pair
with the standing audit query in [DATABASE.md](./DATABASE.md#never-reply-twice--the-three-layers).

## Local commands (CI)

```bash
npm run build     # production build (env validated lazily; no secrets needed)
npx vitest run    # unit tests
npm run lint
```
