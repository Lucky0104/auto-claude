-- Atomic claim of pending comment events.
--
-- Guarantees:
--  * concurrent callers (webhook after() tasks + minutely sweeper) never
--    process the same event twice: the conditional UPDATE re-checks
--    status='received' on the locked row version (READ COMMITTED), so the
--    loser sees status='processing' and skips it;
--  * per-page toggles / workspace pause are enforced at claim time, so
--    flipping a switch also stops already-queued events;
--  * per-page rate limit: at most (cap - replies in the last minute) events
--    are claimed per page per call — overflow drains via the sweeper.

create or replace function public.claim_comment_events(
  p_ids   bigint[] default null,
  p_batch int      default 25
)
returns setof public.comment_events
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select
      ce.id,
      row_number() over (partition by ce.page_id order by ce.created_at) as rn,
      coalesce((w.settings->>'max_replies_per_page_per_min')::int, 10) as cap,
      (
        select count(*)::int from public.comment_events r
        where r.page_id = ce.page_id
          and r.replied_at > now() - interval '1 minute'
      ) as recent
    from public.comment_events ce
    join public.connected_pages p on p.page_id = ce.page_id
    join public.workspaces w on w.id = ce.workspace_id
    where ce.status = 'received'
      and (p_ids is null or ce.id = any (p_ids))
      and not coalesce((w.settings->>'paused')::boolean, false)
      and (
        (ce.platform = 'facebook'  and p.fb_enabled) or
        (ce.platform = 'instagram' and p.ig_enabled)
      )
    order by ce.created_at
    limit 200
  ),
  eligible as (
    select c.id
    from candidates c
    where c.rn <= greatest(c.cap - c.recent, 0)
    limit p_batch
  )
  update public.comment_events ce
     set status     = 'processing',
         claimed_at = now(),
         attempts   = ce.attempts + 1
   where ce.id in (select e.id from eligible e)
     and ce.status = 'received'
  returning ce.*;
end;
$$;

revoke all on function public.claim_comment_events(bigint[], int) from public;
-- Only the service role may execute (it bypasses RLS anyway, but be explicit).
grant execute on function public.claim_comment_events(bigint[], int) to service_role;

-- Sweeper maintenance: requeue / expire stuck rows. Called by the
-- process-pending job before claiming.
create or replace function public.sweep_comment_events()
returns table (requeued int, needs_review int, expired int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requeued int;
  v_review   int;
  v_expired  int;
begin
  -- processing/classified stuck >10 min: safe to retry (no reply attempted yet)
  update public.comment_events
     set status = 'received', claimed_at = null
   where status in ('processing', 'classified')
     and claimed_at < now() - interval '10 minutes'
     and attempts < 3;
  get diagnostics v_requeued = row_count;

  update public.comment_events
     set status = 'failed', error = coalesce(error, 'max attempts exceeded')
   where status in ('processing', 'classified')
     and claimed_at < now() - interval '10 minutes'
     and attempts >= 3;

  -- replying stuck >10 min: the Graph POST may have landed — NEVER auto-retry
  update public.comment_events
     set status = 'needs_review',
         error  = coalesce(error, 'stale replying state — verify on the post before retrying')
   where status = 'replying'
     and claimed_at < now() - interval '10 minutes';
  get diagnostics v_review = row_count;

  -- received older than 24h (page toggled off / workspace paused): expire so
  -- re-enabling a page doesn't suddenly reply to day-old comments
  update public.comment_events
     set status = 'skipped', skip_reason = 'expired'
   where status = 'received'
     and created_at < now() - interval '24 hours';
  get diagnostics v_expired = row_count;

  return query select v_requeued, v_review, v_expired;
end;
$$;

revoke all on function public.sweep_comment_events() from public;
grant execute on function public.sweep_comment_events() to service_role;
