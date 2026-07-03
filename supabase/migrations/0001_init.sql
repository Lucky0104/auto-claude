-- Meta Auto-Commenter — initial schema
-- Multi-tenant: workspace per business, RLS isolates members.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- profiles: bridge between auth.users and Facebook identity
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  fb_user_id text not null unique,
  name       text,
  avatar_url text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- workspaces
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  owner_id        uuid not null references auth.users (id) on delete cascade,
  sheet_id        text,
  sheet_synced_at timestamptz,
  sheet_hash      text,
  settings        jsonb not null default '{
    "paused": false,
    "confidence_threshold": 0.6,
    "default_language": "english",
    "max_replies_per_page_per_min": 10
  }'::jsonb,
  created_at      timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null default 'owner',
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- ---------------------------------------------------------------------------
-- meta_connections: one row per (workspace, FB user) OAuth grant
-- ---------------------------------------------------------------------------
create table public.meta_connections (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  fb_user_id       text not null,
  fb_user_name     text,
  user_token_enc   text,
  token_expires_at timestamptz,
  scopes           text[],
  status           text not null default 'active'
    check (status in ('active', 'expiring', 'invalid', 'revoked')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (workspace_id, fb_user_id)
);

-- ---------------------------------------------------------------------------
-- connected_pages: page_id globally unique => a page can only ever be
-- automated by ONE workspace (prevents cross-tenant double replies).
-- ---------------------------------------------------------------------------
create table public.connected_pages (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  connection_id      uuid references public.meta_connections (id) on delete set null,
  page_id            text not null unique,
  page_name          text,
  page_token_enc     text,
  ig_account_id      text,
  ig_username        text,
  fb_enabled         boolean not null default false,
  ig_enabled         boolean not null default false,
  webhook_subscribed boolean not null default false,
  created_at         timestamptz not null default now()
);

create index connected_pages_ig_account_idx on public.connected_pages (ig_account_id);
create index connected_pages_workspace_idx on public.connected_pages (workspace_id);

-- ---------------------------------------------------------------------------
-- response_templates: synced from the tenant's Google Sheet.
-- Soft-delete via is_active (classifier enum stability).
-- ---------------------------------------------------------------------------
create table public.response_templates (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  query_type_key   text not null,
  query_type_label text not null,
  language_key     text not null,
  body             text not null,
  row_index        int not null default 0,
  is_active        boolean not null default true,
  source           text not null default 'sheet',
  updated_at       timestamptz not null default now(),
  unique (workspace_id, query_type_key, language_key)
);

create index response_templates_active_idx
  on public.response_templates (workspace_id, is_active);

-- ---------------------------------------------------------------------------
-- comment_events: one row per comment seen. UNIQUE(platform, comment_id) is
-- the dedupe backbone — "never reply twice" starts here.
-- ---------------------------------------------------------------------------
create table public.comment_events (
  id                  bigint generated always as identity primary key,
  workspace_id        uuid not null references public.workspaces (id) on delete cascade,
  page_id             text not null,
  platform            text not null check (platform in ('facebook', 'instagram')),
  comment_id          text not null,
  post_id             text,
  parent_comment_id   text,
  commenter_id        text,
  commenter_name      text,
  message             text,
  classified_type     text,
  classified_language text,
  confidence          numeric,
  extracted_name      text,
  extracted_city      text,
  reply_text          text,
  reply_comment_id    text,
  status              text not null default 'received'
    check (status in ('received', 'processing', 'classified', 'replying',
                      'replied', 'skipped', 'failed', 'needs_review')),
  skip_reason         text,
  error               text,
  attempts            int not null default 0,
  claimed_at          timestamptz,
  raw                 jsonb,
  created_at          timestamptz not null default now(),
  replied_at          timestamptz,
  unique (platform, comment_id)
);

create index comment_events_status_idx on public.comment_events (status, created_at);
create index comment_events_workspace_idx on public.comment_events (workspace_id, created_at desc);
create index comment_events_page_replied_idx on public.comment_events (page_id, replied_at);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
create or replace function public.is_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
  );
$$;

revoke all on function public.is_member(uuid) from public;
grant execute on function public.is_member(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.meta_connections enable row level security;
alter table public.connected_pages enable row level security;
alter table public.response_templates enable row level security;
alter table public.comment_events enable row level security;

-- profiles: users see/update only their own row
create policy profiles_select on public.profiles
  for select using (user_id = auth.uid());
create policy profiles_update on public.profiles
  for update using (user_id = auth.uid());

-- workspaces
create policy workspaces_select on public.workspaces
  for select using (public.is_member(id));
create policy workspaces_update on public.workspaces
  for update using (public.is_member(id));

-- workspace_members (is_member is security definer: no recursion)
create policy workspace_members_select on public.workspace_members
  for select using (public.is_member(workspace_id));

-- meta_connections: members can read status (tokens stay encrypted anyway)
create policy meta_connections_select on public.meta_connections
  for select using (public.is_member(workspace_id));

-- connected_pages: members read + toggle
create policy connected_pages_select on public.connected_pages
  for select using (public.is_member(workspace_id));
create policy connected_pages_update on public.connected_pages
  for update using (public.is_member(workspace_id));

-- response_templates: members read
create policy response_templates_select on public.response_templates
  for select using (public.is_member(workspace_id));

-- comment_events: members read + update (manual retry)
create policy comment_events_select on public.comment_events
  for select using (public.is_member(workspace_id));
create policy comment_events_update on public.comment_events
  for update using (public.is_member(workspace_id));

-- Inserts/deletes happen exclusively through the service role (bypasses RLS).

-- updated_at maintenance
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger response_templates_touch
  before update on public.response_templates
  for each row execute function public.touch_updated_at();

create trigger meta_connections_touch
  before update on public.meta_connections
  for each row execute function public.touch_updated_at();
