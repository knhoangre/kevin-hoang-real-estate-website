-- Blog posts shared to Kevin's Google Business Profile, one a day.
--
-- Kevin asked on 2026-12-16 for every blog post to go onto his Business Profile
-- as an update, one a day: newest first, each post once and never again, and a
-- new post the morning after it is published. The `google-business-posts` edge
-- function does the posting; _shared/googleBusinessPosts.ts decides what is
-- posted, and in what words.
--
-- TWO TABLES, and both are the function's alone. Nothing in a browser reads or
-- writes them: /admin/google-posts asks the function, which checks the admin
-- itself. So RLS is on with no policy, and every privilege is revoked from anon
-- and authenticated by name (Supabase grants new tables to both directly).

-- One row per blog post that has been dealt with: posted (by the 9 AM run, by
-- Post now, or by hand), skipped, or refused by Google. The slug is the key,
-- which is what makes "each post once" true whatever presses what: a second
-- post of the same slug has no row to claim.
CREATE TABLE IF NOT EXISTS public.gbp_posts (
  slug TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('posting', 'posted', 'skipped', 'failed')),
  -- How it went out: the 9 AM run, Post now, or Kevin posting it himself.
  how TEXT CHECK (how IN ('auto', 'now', 'by hand')),
  -- The Boston date it went out, was skipped or was refused.
  day DATE NOT NULL,
  -- What Google calls the post (accounts/…/locations/…/localPosts/…), the
  -- state it reported (LIVE, PROCESSING, REJECTED) and the link to see it.
  google_name TEXT,
  google_state TEXT,
  search_url TEXT,
  error TEXT,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gbp_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gbp_posts FROM anon, authenticated;

-- One row per morning. The day is the key, so the morning run CLAIMS its day
-- before it posts anything: the schedule fires twice (see below) and a retry or
-- a forced run must not post a second time. It is also how the page says
-- "This morning: Google sign-in expired".
CREATE TABLE IF NOT EXISTS public.gbp_post_runs (
  day DATE PRIMARY KEY,
  outcome TEXT NOT NULL CHECK (outcome IN ('running', 'posted', 'already_posted', 'nothing_new', 'waiting', 'failed')),
  slug TEXT,
  error TEXT,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gbp_post_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gbp_post_runs FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- The 9 AM run
-- ---------------------------------------------------------------------------
-- pg_cron runs in UTC and Boston moves an hour twice a year, so the job fires
-- at 13:00 AND 14:00 UTC (9 AM in summer time and 9 AM in winter), and the
-- function goes ahead only on whichever of the two is 9 o'clock in Boston.
--
-- The key is the vault secret idx-sync already uses (it is the service-role
-- key, whatever its name says), read the same way, for the reason given in
-- 20260901090000_schedule_idx_sync.sql: cron.job stores its command as plain
-- text.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job j WHERE j.jobname = 'google-business-posts') THEN
    PERFORM cron.unschedule('google-business-posts');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.trigger_google_business_posts()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  key TEXT;
BEGIN
  SELECT decrypted_secret INTO key
  FROM vault.decrypted_secrets
  WHERE name = 'idx_sync_service_key';

  IF key IS NULL THEN
    RAISE EXCEPTION 'vault secret idx_sync_service_key is not set';
  END IF;

  RETURN net.http_post(
    url := 'https://zvipgykolpoxukyjgffx.supabase.co/functions/v1/google-business-posts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || key
    ),
    body := '{"action":"run"}'::jsonb,
    timeout_milliseconds := 60000
  );
END;
$$;

-- By name as well as from PUBLIC: Supabase grants every new function in
-- `public` to anon and authenticated directly.
REVOKE ALL ON FUNCTION public.trigger_google_business_posts() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('google-business-posts', '0 13,14 * * *', $$ SELECT public.trigger_google_business_posts() $$);
