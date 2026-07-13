-- Observability & compliance tables (additive; no changes to 0001 tables).
--
-- Mirrors the 0001 RLS pattern: workspace-scoped SELECT for members via
-- is_member(); all INSERTs happen through the service role (bypasses RLS).

-- ---------------------------------------------------------------------------
-- ai_logs: one row per Claude classification call (token accounting).
-- ---------------------------------------------------------------------------
create table public.ai_logs (
  id               bigint generated always as identity primary key,
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  comment_event_id bigint references public.comment_events (id) on delete set null,
  model            text not null,
  input_tokens     int not null default 0,
  output_tokens    int not null default 0,
  latency_ms       int,
  created_at       timestamptz not null default now()
);

create index ai_logs_workspace_idx on public.ai_logs (workspace_id, created_at desc);

-- ---------------------------------------------------------------------------
-- webhook_events: raw delivery ledger (covers deliveries that map to no
-- comment — edits, deletes, unknown pages — which comment_events never sees).
-- ---------------------------------------------------------------------------
create table public.webhook_events (
  id               bigint generated always as identity primary key,
  object           text,
  signature_valid  boolean not null default false,
  entry_count      int not null default 0,
  comment_count    int not null default 0,
  processed        boolean not null default false,
  received_at      timestamptz not null default now(),
  raw              jsonb
);

create index webhook_events_received_idx on public.webhook_events (received_at desc);

-- ---------------------------------------------------------------------------
-- audit_logs: dashboard mutations (connect/disconnect/toggle/settings/sheet).
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id             bigint generated always as identity primary key,
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  actor_user_id  uuid references auth.users (id) on delete set null,
  action         text not null,
  target         text,
  metadata       jsonb,
  created_at     timestamptz not null default now()
);

create index audit_logs_workspace_idx on public.audit_logs (workspace_id, created_at desc);

-- ---------------------------------------------------------------------------
-- data_deletion_requests: backs the Meta data-deletion status URL so a
-- returned confirmation_code can actually be looked up.
-- ---------------------------------------------------------------------------
create table public.data_deletion_requests (
  confirmation_code text primary key,
  fb_user_id        text not null,
  pages_affected    int not null default 0,
  created_at        timestamptz not null default now()
);

create index data_deletion_requests_fb_user_idx
  on public.data_deletion_requests (fb_user_id);

-- ---------------------------------------------------------------------------
-- RLS: members read their workspace's rows; writes go through service role.
-- ---------------------------------------------------------------------------
alter table public.ai_logs enable row level security;
alter table public.webhook_events enable row level security;
alter table public.audit_logs enable row level security;
alter table public.data_deletion_requests enable row level security;

create policy ai_logs_select on public.ai_logs
  for select using (public.is_member(workspace_id));

create policy audit_logs_select on public.audit_logs
  for select using (public.is_member(workspace_id));

-- webhook_events and data_deletion_requests are operator/compliance data with
-- no workspace scoping — service-role only (no member SELECT policy).

-- ---------------------------------------------------------------------------
-- workspace_usage_daily: per-(workspace, day) rollup powering the dashboard's
-- "AI Usage / Monthly Tokens". A view needs no write path.
-- ---------------------------------------------------------------------------
create view public.workspace_usage_daily
with (security_invoker = true) as
with events as (
  select
    workspace_id,
    date_trunc('day', created_at)::date as day,
    count(*)                                          as comments_received,
    count(*) filter (where status = 'replied')        as replies_sent
  from public.comment_events
  group by 1, 2
),
ai as (
  select
    workspace_id,
    date_trunc('day', created_at)::date as day,
    count(*)                 as ai_calls,
    sum(input_tokens)::bigint  as input_tokens,
    sum(output_tokens)::bigint as output_tokens
  from public.ai_logs
  group by 1, 2
)
select
  coalesce(e.workspace_id, a.workspace_id) as workspace_id,
  coalesce(e.day, a.day)                   as day,
  coalesce(e.comments_received, 0)         as comments_received,
  coalesce(e.replies_sent, 0)              as replies_sent,
  coalesce(a.ai_calls, 0)                  as ai_calls,
  coalesce(a.input_tokens, 0)              as input_tokens,
  coalesce(a.output_tokens, 0)             as output_tokens
from events e
full outer join ai a
  on e.workspace_id = a.workspace_id and e.day = a.day;

-- security_invoker makes the view honour the querying user's RLS on the
-- underlying tables, so members only ever see their own workspace's usage.
