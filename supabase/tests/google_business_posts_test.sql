-- Assertions for 20261216100000_google_business_posts.
--
-- Run with: sh supabase/tests/run.sh (which applies the migration twice, so
-- re-running it is checked too).
--
-- Two promises rest on these tables: a blog post goes to Google once, and the
-- morning run posts at most once a day. Both are keys, so both are asserted
-- here rather than trusted to the function.

\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION ok(cond BOOLEAN, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF cond THEN RAISE NOTICE 'ok   %', label;
  ELSE RAISE EXCEPTION 'FAIL %', label; END IF;
END; $$;

CREATE OR REPLACE FUNCTION raises(sql TEXT, state TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RETURN FALSE;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE = state;
END; $$;

/* What the function does before it posts a blog post: claim its slug. */
CREATE OR REPLACE FUNCTION claim_post(p_slug TEXT, p_how TEXT) RETURNS INT LANGUAGE sql AS $$
  WITH claimed AS (
    INSERT INTO gbp_posts (slug, status, how, day)
    VALUES (p_slug, 'posting', p_how, '2026-12-17')
    ON CONFLICT (slug) DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::INT FROM claimed;
$$;

/* What the 9 AM run does before anything else: claim its day. */
CREATE OR REPLACE FUNCTION claim_day(p_day DATE) RETURNS INT LANGUAGE sql AS $$
  WITH claimed AS (
    INSERT INTO gbp_post_runs (day, outcome)
    VALUES (p_day, 'running')
    ON CONFLICT (day) DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::INT FROM claimed;
$$;

SELECT ok(claim_post('mold-in-massachusetts-homes', 'auto') = 1,
          'the first claim of a blog post gets the row');
SELECT ok(claim_post('mold-in-massachusetts-homes', 'now') = 0,
          'a second claim of the same post gets nothing, so no post goes to Google twice');
SELECT ok(claim_post('foundation-cracks-massachusetts', 'by hand') = 1,
          'another post is its own row');

SELECT ok(claim_day('2026-12-17') = 1, 'the first run of a morning claims the day');
SELECT ok(claim_day('2026-12-17') = 0, 'the second run that morning gets nothing, so posts nothing');
SELECT ok(claim_day('2026-12-18') = 1, 'the next morning is its own claim');

SELECT ok(raises($$INSERT INTO gbp_posts (slug, status, day) VALUES ('x', 'queued', '2026-12-17')$$, '23514'),
          'a status other than posting, posted, skipped or failed is refused');
SELECT ok(raises($$INSERT INTO gbp_posts (slug, status, how, day) VALUES ('y', 'posted', 'pigeon', '2026-12-17')$$, '23514'),
          'a way of posting that is not on the list is refused');
SELECT ok(raises($$INSERT INTO gbp_posts (slug, status) VALUES ('z', 'posted')$$, '23502'),
          'every row says which day it was');
SELECT ok(raises($$INSERT INTO gbp_post_runs (day, outcome) VALUES ('2026-12-19', 'maybe')$$, '23514'),
          'a run outcome that is not on the list is refused');

SELECT ok(NOT has_table_privilege('anon', 'public.gbp_posts', 'SELECT')
          AND NOT has_table_privilege('anon', 'public.gbp_posts', 'INSERT')
          AND NOT has_table_privilege('anon', 'public.gbp_post_runs', 'SELECT')
          AND NOT has_table_privilege('anon', 'public.gbp_post_runs', 'INSERT'),
          'the public key can neither read nor claim');
SELECT ok(NOT has_table_privilege('authenticated', 'public.gbp_posts', 'SELECT')
          AND NOT has_table_privilege('authenticated', 'public.gbp_posts', 'INSERT')
          AND NOT has_table_privilege('authenticated', 'public.gbp_posts', 'UPDATE')
          AND NOT has_table_privilege('authenticated', 'public.gbp_posts', 'DELETE')
          AND NOT has_table_privilege('authenticated', 'public.gbp_post_runs', 'SELECT')
          AND NOT has_table_privilege('authenticated', 'public.gbp_post_runs', 'INSERT'),
          'nor can a signed-in browser, admin or not: the edge function reads them for the page');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE relname = 'gbp_posts')
          AND (SELECT relrowsecurity FROM pg_class WHERE relname = 'gbp_post_runs'),
          'RLS is on, with no policy, as a second lock');

SELECT ok(NOT has_function_privilege('anon', 'public.trigger_google_business_posts()', 'EXECUTE')
          AND NOT has_function_privilege('authenticated', 'public.trigger_google_business_posts()', 'EXECUTE'),
          'nobody with a browser key can set off the morning run');

SELECT ok((SELECT count(*) FROM cron.job WHERE jobname = 'google-business-posts') = 1,
          'applied twice, the run is scheduled once');
SELECT ok((SELECT schedule FROM cron.job WHERE jobname = 'google-business-posts') = '0 13,14 * * *',
          'at 13:00 and 14:00 UTC, one of which is 9 AM in Boston');
