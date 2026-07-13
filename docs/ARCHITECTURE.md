# Architecture

## 1. System architecture

```mermaid
flowchart TB
  subgraph Meta["Meta Platform"]
    FB["Facebook Pages"]
    IG["Instagram Business"]
    GraphAPI["Graph API"]
    Webhooks["Webhooks (Page feed / IG comments)"]
  end

  subgraph Vercel["Vercel (Next.js 16)"]
    Landing["/ landing + Login with Facebook"]
    OAuth["/api/meta/* — OAuth, deauth, data-deletion"]
    WH["/api/webhooks/meta — verify + dedupe + enqueue"]
    Jobs["/api/jobs/* — process-pending / sync-sheets / check-tokens"]
    Dash["/dashboard/* — RSC + Server Actions"]
    Pipeline["lib/pipeline — classify → gate → template → reply"]
  end

  subgraph Supabase["Supabase"]
    PG[("PostgreSQL + RLS")]
    Auth["Supabase Auth"]
    Cron["pg_cron + pg_net"]
    Vault["Vault (jobs_secret, app_url)"]
  end

  Anthropic["Anthropic Claude (Haiku)"]
  Sheets["Google Sheets (per-tenant)"]

  Webhooks -->|"signed POST"| WH
  WH --> PG
  WH -.->|"after()"| Pipeline
  Cron -->|"x-jobs-secret"| Jobs
  Jobs --> Pipeline
  Pipeline --> Anthropic
  Pipeline -->|"page token"| GraphAPI
  Jobs --> Sheets
  Dash --> PG
  OAuth --> GraphAPI
  OAuth --> Auth
  Cron --> Vault
```

**Design tenets**

- **No standing infrastructure beyond Vercel + Supabase.** Background work is
  driven by `pg_cron` → `pg_net` HTTP calls into `/api/jobs/*`, plus Next.js
  `after()` for the webhook fast-path. There is no separate queue/worker fleet.
- **Every write path that ingests external data uses the service-role client**
  (bypasses RLS); every user-facing read/write uses the RLS-scoped client, so
  tenant isolation is enforced by Postgres, not application code.
- **"Never reply twice" is a first-class invariant**, enforced at three layers
  (unique index, atomic claim, compare-and-set before the Graph POST).

## 2. Folder structure

```
app/
  page.tsx                     Landing + "Login with Facebook"
  privacy/page.tsx             Privacy + data-deletion policy
  layout.tsx
  api/
    meta/
      login/route.ts           Start OAuth (HMAC-signed CSRF state)
      callback/route.ts        Token exchange, encrypt, stage pages, session
      deauthorize/route.ts     Meta deauthorize callback
      data-deletion/route.ts   Meta data-deletion callback (+ PII purge)
      data-deletion/status/route.ts  Confirmation-code lookup
    webhooks/meta/route.ts     Verify handshake + comment delivery
    jobs/
      process-pending/route.ts Minutely sweep + claim + process
      sync-sheets/route.ts     Hourly sheet re-sync (p-limit fan-out)
      check-tokens/route.ts    Daily token health (p-limit fan-out)
    sheets/sync/route.ts       On-demand sheet sync
  dashboard/
    page.tsx                   Pages + weekly stats + AI usage
    connect/page.tsx           Pick staged pages to automate
    activity/page.tsx          Paginated comment-event log + retry
    templates/page.tsx         Template pivot (type × language)
    settings/page.tsx          Sheet URL + automation settings
    actions.ts                 Server actions (all mutations + audit)
components/
  dashboard/page-toggles.tsx   Optimistic FB/IG switches
  ui/*                         card, button, badge, input, switch, table
lib/
  meta/graph.ts                Typed Graph client (+ appsecret_proof)
  meta/webhook.ts              Pure webhook parser (echo/loop prevention)
  meta/signed-request.ts       Meta signed_request verification
  classify/classifier.ts       Claude forced-tool classification
  pipeline/process.ts          The state machine
  sheets/client.ts             Google Sheets read (service account)
  sheets/sync.ts               Sheet → response_templates
  templates/{slug,fill,lookup}.ts  Slugs, placeholder fill, fallback lookup
  crypto.ts                    AES-256-GCM for tokens at rest
  audit.ts                     recordAudit() helper
  auth/bridge.ts               FB identity → Supabase Auth session
  workspace.ts                 getCurrentWorkspace() (RLS)
  supabase/{server,admin}.ts   RLS client / service-role client
  env.ts, log.ts, types.ts, utils.ts
supabase/migrations/
  0001_init.sql                Core schema + RLS
  0002_claim_fn.sql            claim_comment_events / sweep_comment_events
  0003_cron.sql                pg_cron schedules (templated)
  0004_observability.sql       ai_logs / webhook_events / audit_logs / usage view
proxy.ts                       Middleware: refresh session, gate /dashboard
```

> Note: the Next.js middleware lives in `proxy.ts` exporting `proxy` (this
> build's convention), not `middleware.ts`.

## 3. OAuth connect flow

```mermaid
sequenceDiagram
  actor User
  participant App as Next.js
  participant Meta
  participant DB as Supabase

  User->>App: Click "Login with Facebook" (/api/meta/login)
  App->>App: random state, HMAC-sign, set httpOnly cookie
  App-->>User: 302 to Meta OAuth dialog (config_id or scopes)
  User->>Meta: Log in + approve permissions
  Meta-->>App: 302 /api/meta/callback?code&state
  App->>App: constant-time verify state vs cookie
  App->>Meta: exchange code → short token → long-lived token
  App->>Meta: /me + debug_token (identity + granted scopes)
  App->>DB: find/create Supabase user + workspace
  App->>DB: upsert meta_connections (encrypted user token)
  App->>Meta: GET /me/accounts (pages + IG accounts, paginated)
  App->>DB: stage connected_pages (encrypted page tokens, disabled)
  Note over App,DB: page_id is globally UNIQUE — a page owned by another<br/>workspace is counted as a conflict, never reassigned
  App->>DB: establish session (admin magiclink → verifyOtp, no email)
  App-->>User: 302 /dashboard/connect
```

Users never enter Facebook credentials — only the official OAuth dialog on
Meta's own site is used. Pages arrive **disabled**; the user opts each one in on
`/dashboard/connect`, which is where the app subscribes the page's webhook.

## 4. Webhook → reply flow

```mermaid
sequenceDiagram
  participant Meta
  participant WH as /api/webhooks/meta
  participant DB as Supabase
  participant Pipe as lib/pipeline
  participant Claude
  participant Graph as Graph API

  Meta->>WH: POST (X-Hub-Signature-256)
  WH->>WH: constant-time HMAC verify
  WH->>DB: insert webhook_events ledger row
  WH->>WH: parseWebhook — drop edits/deletes + own-comment echoes
  WH->>DB: resolve page/IG → workspace (drop unmapped)
  WH->>DB: upsert comment_events ON CONFLICT(platform,comment_id) DO NOTHING
  WH-->>Meta: 200 (fast ACK)
  WH->>Pipe: after() → processEvents(newIds)
  Pipe->>DB: claim_comment_events (received→processing, atomic)
  Pipe->>Claude: classify (type + language + name/city)
  Pipe->>DB: ai_logs (token usage) + status=classified
  Pipe->>Pipe: gates — spam / unknown / low-confidence → skip
  Pipe->>DB: lookup template (type × language, with fallback)
  Pipe->>DB: compare-and-set classified→replying (guard)
  Pipe->>Graph: POST reply (decrypted page token)
  Pipe->>DB: status=replied + reply_comment_id
```

If the webhook instance dies after the 200 ACK, the minutely sweeper
(`process-pending`) requeues any `received` rows — no comment is lost.

## 5. AI processing flow (per comment)

```mermaid
flowchart TD
  A["claimed event"] --> B{parent_comment_id?}
  B -->|yes| S1["skip: reply_depth"]
  B -->|no| C{hasClassifiableText?}
  C -->|no| S2["skip: no_text"]
  C -->|yes| D["load workspace settings + page token + active templates"]
  D --> E{templates synced?}
  E -->|no| S3["skip: no_templates_synced"]
  E -->|yes| F["Claude classify (enum-constrained to this workspace's types)"]
  F --> G{is_spam?}
  G -->|yes| S4["skip: spam"]
  G -->|no| H{unknown OR confidence < threshold?}
  H -->|yes| S5["skip: low_confidence"]
  H -->|no| I["lookup template: exact → default lang → english → any"]
  I --> J["fillTemplate [Name]/[City]"]
  J --> K["guard: classified→replying (CAS)"]
  K --> L["POST reply via Graph API"]
  L -->|ok| M["replied"]
  L -->|auth error 190/102| N["connection=invalid; failed"]
  L -->|rate limit 4/17/32/613 & attempts<3| O["requeue: received"]
  L -->|other error / 5xx| P["needs_review (never auto-retry)"]
```

The classifier uses **forced tool use with a strict schema** whose `query_type`
and `language` enums are built from the workspace's active templates — the model
**cannot** return a key that has no template, which is the core anti-hallucination
guarantee. Replies are canned template text with placeholders filled, never
free-form generated prose.

## 6. Background / cron sweep

```mermaid
sequenceDiagram
  participant Cron as pg_cron
  participant Job as /api/jobs/process-pending
  participant DB as Supabase

  Cron->>Job: every minute (x-jobs-secret from Vault)
  Job-->>Cron: 202 (fast return)
  Job->>DB: sweep_comment_events()
  Note over DB: processing/classified stuck >10m & attempts<3 → received<br/>attempts≥3 → failed<br/>replying stuck >10m → needs_review (POST may have landed)<br/>received >24h → skipped:expired
  Job->>DB: claim_comment_events() → processEvents()
```

Two more cron jobs: `sync-sheets` (hourly, minute 7) re-pulls each tenant's
Google Sheet; `check-tokens` (daily) validates each connection's long-lived
token via `debug_token` and drives the dashboard "Reconnect Facebook" banner.
Both fan out across tenants with `p-limit(5)`.

## 7. Multi-tenancy model

A **workspace** is the tenant. Isolation is enforced by RLS: the
`is_member(workspace_id)` security-definer helper gates SELECT/UPDATE on every
workspace-scoped table, and inserts/deletes go exclusively through the
service-role client. Cross-tenant page theft is structurally impossible —
`connected_pages.page_id` is globally `UNIQUE`, so a page can only ever be
automated by one workspace. See [DATABASE.md](./DATABASE.md) for the policies.
