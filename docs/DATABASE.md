# Database

PostgreSQL on Supabase. Four migrations, applied in order. Migrations 0001–0002
are the core; 0003 wires cron; 0004 is additive observability.

## ERD

```mermaid
erDiagram
  auth_users ||--o| profiles : "fb identity bridge"
  auth_users ||--o{ workspaces : owns
  workspaces ||--o{ workspace_members : has
  auth_users ||--o{ workspace_members : "member of"
  workspaces ||--o{ meta_connections : has
  meta_connections ||--o{ connected_pages : "grants tokens"
  workspaces ||--o{ connected_pages : owns
  workspaces ||--o{ response_templates : has
  workspaces ||--o{ comment_events : has
  workspaces ||--o{ ai_logs : has
  comment_events ||--o{ ai_logs : "classified by"
  workspaces ||--o{ audit_logs : has

  workspaces {
    uuid id PK
    text name
    uuid owner_id FK
    text sheet_id
    jsonb settings
  }
  connected_pages {
    uuid id PK
    uuid workspace_id FK
    text page_id UK "globally unique"
    text page_token_enc "encrypted"
    text ig_account_id
    bool fb_enabled
    bool ig_enabled
    bool webhook_subscribed
  }
  comment_events {
    bigint id PK
    uuid workspace_id FK
    text platform
    text comment_id "UNIQUE(platform,comment_id)"
    text status
    int attempts
    text reply_comment_id
  }
```

## Tables (migration 0001)

| Table | Purpose | Key columns / constraints |
| --- | --- | --- |
| `profiles` | Bridge `auth.users` ↔ Facebook identity | `user_id` PK→auth.users, `fb_user_id` UNIQUE |
| `workspaces` | The tenant | `owner_id`, `sheet_id`, `sheet_hash`, `settings jsonb` (paused / confidence_threshold / default_language / max_replies_per_page_per_min) |
| `workspace_members` | Membership join | PK(`workspace_id`, `user_id`), `role` |
| `meta_connections` | Per-(workspace, FB user) OAuth grant | `user_token_enc`, `token_expires_at`, `scopes[]`, `status` ∈ active/expiring/invalid/revoked, UNIQUE(`workspace_id`,`fb_user_id`) |
| `connected_pages` | Automated FB page + linked IG account | **`page_id` globally UNIQUE**, `page_token_enc`, `ig_account_id`, `fb_enabled`, `ig_enabled`, `webhook_subscribed` |
| `response_templates` | Sheet-synced replies | UNIQUE(`workspace_id`,`query_type_key`,`language_key`), `is_active` (soft delete), `body` |
| `comment_events` | One row per comment seen | **UNIQUE(`platform`,`comment_id`)**, classification + reply fields, `status`, `attempts`, `claimed_at` |

### Indexes

`connected_pages`: `(ig_account_id)`, `(workspace_id)`.
`response_templates`: `(workspace_id, is_active)`.
`comment_events`: `(status, created_at)`, `(workspace_id, created_at desc)`, `(page_id, replied_at)`.

## Observability tables (migration 0004, additive)

| Table / view | Purpose |
| --- | --- |
| `ai_logs` | One row per Claude classification: `model`, `input_tokens`, `output_tokens`, `latency_ms`, `comment_event_id` |
| `webhook_events` | Raw delivery ledger: `object`, `signature_valid`, `entry_count`, `comment_count`, `processed`, `raw` — captures deliveries `comment_events` never sees (edits, deletes, unknown pages, bad signatures) |
| `audit_logs` | Dashboard mutations: `actor_user_id`, `action`, `target`, `metadata` |
| `data_deletion_requests` | `confirmation_code` PK — backs the Meta data-deletion status URL |
| `workspace_usage_daily` (view) | Per-(workspace, day) rollup of comments/replies/ai_calls/tokens; `security_invoker`, so it honors the caller's RLS |

## Row Level Security

RLS is enabled on every workspace-scoped table. The gate is a
`security definer` helper (avoids recursion when a policy on
`workspace_members` needs to read `workspace_members`):

```sql
create function public.is_member(ws uuid) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
  );
$$;
```

- **SELECT** policies gate `workspaces`, `workspace_members`, `meta_connections`,
  `connected_pages`, `response_templates`, `comment_events`, `ai_logs`,
  `audit_logs` on `is_member(workspace_id)`. `profiles` is scoped to
  `user_id = auth.uid()`.
- **UPDATE** is additionally allowed to members on `connected_pages` (toggles)
  and `comment_events` (manual retry).
- **No INSERT/DELETE policies** — every ingestion/mutation write goes through the
  service-role client, which bypasses RLS. A bug that used the RLS client to
  insert would fail loudly rather than leak.
- `webhook_events` and `data_deletion_requests` are operator/compliance data
  with no workspace scoping — service-role only, no member SELECT policy.

## Concurrency functions (migration 0002)

`claim_comment_events(p_ids, p_batch)` — atomically flips `received → processing`
in a single conditional `UPDATE ... WHERE status='received'`, so concurrent
callers (the webhook `after()` task and the minutely sweeper) can never
double-claim under READ COMMITTED. It also enforces, **at claim time**:

- workspace `paused` (flipping pause stops already-queued events),
- per-platform page enable flags,
- a per-page-per-minute reply cap (overflow drains via the sweeper).

`sweep_comment_events()` — maintenance run before each claim:

| Condition | Action |
| --- | --- |
| `processing`/`classified` stuck >10 min, attempts < 3 | requeue → `received` |
| same, attempts ≥ 3 | `failed` |
| `replying` stuck >10 min | `needs_review` — the Graph POST may have landed; **never auto-retry** |
| `received` older than 24h | `skipped: expired` |

Both functions are `security definer`, granted to `service_role` only.

## "Never reply twice" — the three layers

1. **Insert dedupe:** `upsert ... ON CONFLICT (platform, comment_id) DO NOTHING`;
   only freshly-inserted ids are returned and processed, so webhook
   redeliveries are no-ops.
2. **Atomic claim:** the conditional `UPDATE` in `claim_comment_events` means at
   most one runner transitions a given event out of `received`.
3. **Compare-and-set before the POST:** the pipeline sets `classified → replying`
   with `.eq("status","classified")` and only posts if that update matched a
   row. A lost guard means another runner already owns the event — it does not
   post.

Standing audit query (should always return zero rows):

```sql
select platform, comment_id, count(*) from comment_events
where reply_comment_id is not null
group by 1, 2 having count(*) > 1;
```

## Applying migrations

Run `0001_init.sql`, `0002_claim_fn.sql`, `0004_observability.sql` as-is, then
`0003_cron.sql` **after** substituting its two placeholders (`__APP_URL__`,
`__JOBS_SECRET__`). Enable the `pgcrypto`, `pg_cron`, and `pg_net` extensions
first. See [DEPLOYMENT.md](./DEPLOYMENT.md).
