-- Scheduling: pg_cron + pg_net call the Vercel job endpoints.
--
-- IMPORTANT: this migration is a TEMPLATE with two placeholders that are
-- substituted at apply time (the deploy step does this):
--   __APP_URL__     e.g. https://your-app.vercel.app
--   __JOBS_SECRET__ same value as the JOBS_SECRET Vercel env var
--
-- The secret lives in Supabase Vault; cron commands read it at runtime, so
-- rotating it is a single vault update.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Store/refresh the jobs secret in Vault
do $$
declare
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = 'jobs_secret';
  if v_id is null then
    perform vault.create_secret('__JOBS_SECRET__', 'jobs_secret');
  else
    perform vault.update_secret(v_id, '__JOBS_SECRET__');
  end if;
end $$;

-- App URL as a DB setting so job schedules survive URL changes with one update
do $$
declare
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = 'app_url';
  if v_id is null then
    perform vault.create_secret('__APP_URL__', 'app_url');
  else
    perform vault.update_secret(v_id, '__APP_URL__');
  end if;
end $$;

-- Minutely sweeper + processor
select cron.schedule(
  'process-pending',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url')
           || '/api/jobs/process-pending',
    headers := jsonb_build_object(
      'x-jobs-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
  $$
);

-- Hourly sheet sync (minute 7 to avoid top-of-hour crowds)
select cron.schedule(
  'sync-sheets',
  '7 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url')
           || '/api/jobs/sync-sheets',
    headers := jsonb_build_object(
      'x-jobs-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
  $$
);

-- Daily token health check at 21:30 UTC (03:00 IST)
select cron.schedule(
  'check-tokens',
  '30 21 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url')
           || '/api/jobs/check-tokens',
    headers := jsonb_build_object(
      'x-jobs-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
  $$
);
