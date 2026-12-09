-- Google's free allowance, counted here so the site cannot go past it.
--
-- Kevin, 2026-12-09: "Can you create something where it doesn't go over the
-- limit? I want to make sure that I don't pay." A client's /picks page uses
-- four things of Google's, each with its own free amount a month (Google's
-- price list, checked 2026-12-09; the amounts reset at midnight Pacific on the
-- 1st, and Google's daily quotas at midnight Pacific):
--
--   maps               a map load (Dynamic Maps, Essentials)             10,000
--   places_text        a restaurant lookup, one page of IDs (Text Search
--                      Essentials IDs Only: UNLIMITED, held here to the
--                      5,000 of the paid kind anyway, in case Google ever
--                      bills it as that)                                  5,000
--   matrix_pro         one home-to-place drive time with traffic
--                      (Compute Route Matrix Pro, per element)            5,000
--   matrix_essentials  one home-to-place transit time (Compute Route
--                      Matrix Essentials, per element)                   10,000
--
-- NOTHING ASKS GOOGLE WITHOUT A YES FROM google_take(). The listing-page
-- function asks before every request it makes with the server key, and the
-- page asks (through the same function) before it creates a Google map. The
-- answer is no once a request would take this month past 90% of the free
-- amount, or today past a quarter of that 90%. So:
--
--   * the month can never reach Google's free amount: the 10% left over covers
--     what this counter cannot see (a map load Google counts that the page did
--     not ask about), and a request is counted when it is ASKED, so one that
--     fails is still counted;
--   * a quiet day's allowance is not lost: whatever is not used stays
--     available for every later day of the month, up to the daily quarter,
--     which exists so one leaked link cannot spend the month in an afternoon.
--
-- Days are Pacific days because Google's are. Counting by Boston's clock would
-- put a request made at 10 PM on the 30th of November in Boston into the wrong
-- month for three hours.
--
-- The table holds counts and nothing of Google's: no place, no time, no
-- address. Google's terms allow keeping none of those, and none is needed.

CREATE TABLE IF NOT EXISTS public.google_usage (
  day DATE NOT NULL,
  sku TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (day, sku)
);

ALTER TABLE public.google_usage ENABLE ROW LEVEL SECURITY;
-- No policy and no grant: the counter writes it, google_usage_now() reads it.
REVOKE ALL ON public.google_usage FROM PUBLIC, anon, authenticated;

/** Google's free amount a month for one of the four, or NULL for anything else. */
CREATE OR REPLACE FUNCTION public.google_free(p_sku TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_sku
    WHEN 'maps' THEN 10000
    WHEN 'places_text' THEN 5000
    WHEN 'matrix_pro' THEN 5000
    WHEN 'matrix_essentials' THEN 10000
  END
$$;

/** What this site lets itself use in a month: 90% of the free amount. */
CREATE OR REPLACE FUNCTION public.google_month_cap(p_sku TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT public.google_free(p_sku) * 9 / 10
$$;

/** And in one day: a quarter of the month's. */
CREATE OR REPLACE FUNCTION public.google_day_cap(p_sku TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT public.google_month_cap(p_sku) / 4
$$;

/** The day an instant falls on by Google's clock. */
CREATE OR REPLACE FUNCTION public.google_day(p_at TIMESTAMPTZ)
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (p_at AT TIME ZONE 'America/Los_Angeles')::date
$$;

/**
 * Asks for `p_units` of one SKU. True, and counted, when the month and the day
 * both have room for all of them; false, and nothing counted, otherwise. Never
 * a partial grant: the caller asks for exactly what it is about to send.
 */
CREATE OR REPLACE FUNCTION public.google_take(p_sku TEXT, p_units INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := public.google_day(now());
  v_month DATE := date_trunc('month', v_today)::date;
  v_month_used INTEGER;
  v_day_used INTEGER;
BEGIN
  IF public.google_free(p_sku) IS NULL OR p_units IS NULL OR p_units < 1 OR p_units > 500 THEN
    RETURN false;
  END IF;

  -- One request at a time per SKU, so two pages opened together cannot both
  -- read "room for one more" and both take it.
  PERFORM pg_advisory_xact_lock(hashtext('google_take'), hashtext(p_sku));

  SELECT COALESCE(SUM(used), 0), COALESCE(SUM(used) FILTER (WHERE day = v_today), 0)
    INTO v_month_used, v_day_used
    FROM public.google_usage
   WHERE sku = p_sku
     AND day >= v_month
     AND day < (v_month + INTERVAL '1 month')::date;

  IF v_month_used + p_units > public.google_month_cap(p_sku)
     OR v_day_used + p_units > public.google_day_cap(p_sku) THEN
    RETURN false;
  END IF;

  INSERT INTO public.google_usage (day, sku, used)
  VALUES (v_today, p_sku, p_units)
  ON CONFLICT (day, sku) DO UPDATE SET used = public.google_usage.used + EXCLUDED.used;
  RETURN true;
END;
$$;

/** For Kevin's page: this month and today against both limits. Admin only. */
CREATE OR REPLACE FUNCTION public.google_usage_now()
RETURNS TABLE (
  sku TEXT,
  used_month INTEGER,
  used_today INTEGER,
  month_cap INTEGER,
  day_cap INTEGER,
  free_month INTEGER,
  resets_on DATE
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := public.google_day(now());
  v_month DATE := date_trunc('month', v_today)::date;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT k.sku,
           COALESCE(SUM(u.used), 0)::integer,
           COALESCE(SUM(u.used) FILTER (WHERE u.day = v_today), 0)::integer,
           public.google_month_cap(k.sku),
           public.google_day_cap(k.sku),
           public.google_free(k.sku),
           (v_month + INTERVAL '1 month')::date
      FROM (VALUES ('maps', 1), ('places_text', 2), ('matrix_pro', 3), ('matrix_essentials', 4)) AS k (sku, ord)
      LEFT JOIN public.google_usage u
        ON u.sku = k.sku
       AND u.day >= v_month
       AND u.day < (v_month + INTERVAL '1 month')::date
     GROUP BY k.sku, k.ord
     ORDER BY k.ord;
END;
$$;

-- Supabase grants every new function to anon and authenticated BY NAME, so a
-- REVOKE FROM PUBLIC alone would leave the counter open to the public key: one
-- loop of google_take() would spend the month and switch Google off for every
-- client. Only the service role (the listing-page function) may take.
REVOKE ALL ON FUNCTION public.google_take(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.google_take(TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.google_usage_now() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.google_usage_now() TO authenticated, service_role;
