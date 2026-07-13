# Meta Auto-Commenter

A multi-tenant platform (ManyChat-style) that auto-replies to comments on your
**Facebook Page** and **Instagram Business** posts — exactly once per comment,
in the commenter's language.

- **Login with Facebook** (Facebook Login for Business, your verified Meta app)
- Replies live in a **Google Sheet** (rows = query types, columns = languages);
  the platform syncs it hourly + on demand
- **Claude** (Haiku) detects each comment's query type + language, extracts
  name/city for personalization
- **Never replies twice**: DB-level dedupe + an at-most-once state machine
- Stack: **Next.js on Vercel + Supabase (Postgres/Auth/RLS/pg_cron)** — no other infra

📖 **Full documentation** — architecture, DB schema, sequence diagrams, API,
security, deployment, and roadmap — lives in [`docs/`](docs/README.md).

## How it works

```
Comment on FB/IG post
   → Meta webhook → /api/webhooks/meta   (HMAC verified, deduped insert)
   → classify with Claude                (type + language + name/city)
   → look up sheet template              (workspace × type × language)
   → fill [Name]/[City] placeholders
   → POST reply via Graph API            (page access token, encrypted at rest)
```

Reliability: a Supabase `pg_cron` job hits `/api/jobs/process-pending` every
minute to requeue stuck events and drain backlogs; `sync-sheets` runs hourly;
`check-tokens` daily (drives the "Reconnect Facebook" banner).

## Setup (owner checklist)

### 1. Meta App Dashboard (your verified Business app, Live mode)

1. **App Review → Permissions**: confirm **Advanced Access** for all 8:
   `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`,
   `pages_manage_metadata`, `pages_manage_engagement`, `instagram_basic`,
   `instagram_manage_comments`, `business_management`.
2. **Products**: add *Facebook Login for Business*, *Webhooks*, *Instagram*.
3. *Facebook Login for Business → Configurations*: create one (token type
   **User access token**, the 8 scopes) → copy its ID into `META_CONFIG_ID`.
4. *Facebook Login → Settings → Valid OAuth Redirect URIs*:
   `https://<your-domain>/api/meta/callback`
5. *App Settings → Basic*: Privacy Policy URL `https://<your-domain>/privacy`,
   Data Deletion Callback `https://<your-domain>/api/meta/data-deletion`,
   (optional) Deauthorize Callback `https://<your-domain>/api/meta/deauthorize`.
6. **After first deploy** — *Products → Webhooks*:
   - Object **Page**: callback `https://<your-domain>/api/webhooks/meta`,
     verify token = your `META_VERIFY_TOKEN`, subscribe field **feed**.
   - Object **Instagram**: same callback, subscribe field **comments**.

### 2. Google service account (reads your response sheet)

1. Google Cloud Console → new project → enable **Google Sheets API**.
2. Create a **service account** (no roles needed) → create a **JSON key**.
3. Put `client_email` / `private_key` into the env vars below.
4. Share your response sheet with the `client_email` as **Viewer**.

Sheet layout: row 1 = `Query Type | <Language 1> | <Language 2> | …`;
each following row = one query type with a full reply per language.
`[Name]` / `[City]` (and Hindi/Bengali/Marathi equivalents) are replaced
per-comment when possible.

### 3. Supabase

1. Create a project (region `ap-south-1` recommended for India).
2. Database → Extensions: enable **pg_cron** and **pg_net**.
3. Run migrations in order: `supabase/migrations/0001_init.sql`,
   `0002_claim_fn.sql`, then `0003_cron.sql` **after** replacing
   `__APP_URL__` and `__JOBS_SECRET__` placeholders.

### 4. Vercel

Import this repo, framework **Next.js**, then set the env vars from
`.env.example`. Deploy, then finish Meta step 6 above.

## Local commands (CI)

```bash
npm run build     # production build
npx vitest run    # unit tests (webhook parser, slugs, placeholder filling)
npm run lint
```

## Verifying "never reply twice"

```bash
META_APP_SECRET=... node scripts/replay-webhook.mjs https://<your-domain> <page-id>
```

Sends the identical signed webhook twice; the second must insert 0 events.
Standing audit query (should always return zero rows):

```sql
select platform, comment_id, count(*) from comment_events
where reply_comment_id is not null
group by 1, 2 having count(*) > 1;
```
