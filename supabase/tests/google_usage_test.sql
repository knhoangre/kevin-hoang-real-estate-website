-- Assertions for the counter that keeps /picks inside Google's free allowance.
--
-- Run with: sh supabase/tests/run.sh
--
-- It runs after listing_send_language_test.sql, so `ok`, `raises` and `become`
-- exist, and so do the admin (…d1) and a signed-in visitor (…d2).

\set ON_ERROR_STOP on

-- ---- the limits --------------------------------------------------------------
SELECT ok(google_free('maps') = 10000 AND google_free('matrix_essentials') = 10000,
          'map loads and transit times: Google''s 10,000 a month');
SELECT ok(google_free('matrix_pro') = 5000 AND google_free('places_text') = 5000,
          'drive times with traffic, and restaurant lookups held to the paid kind: 5,000');
SELECT ok(google_free('geocode') IS NULL, 'nothing else has an allowance');
SELECT ok(google_month_cap('maps') = 9000 AND google_month_cap('matrix_pro') = 4500,
          'the site stops at 90% of the month');
SELECT ok(google_day_cap('maps') = 2250 AND google_day_cap('matrix_pro') = 1125,
          'and at a quarter of that in one day');

-- ---- Google's clock -----------------------------------------------------------
SELECT ok(google_day('2026-12-01 07:59:00+00') = '2026-11-30',
          'just before midnight Pacific is still the last day of November');
SELECT ok(google_day('2026-12-01 08:00:00+00') = '2026-12-01',
          'midnight Pacific starts December');
SELECT ok(google_day('2026-07-01 06:59:00+00') = '2026-06-30'
          AND google_day('2026-07-01 07:00:00+00') = '2026-07-01',
          'and in summer it is an hour earlier');

-- ---- taking -------------------------------------------------------------------
SELECT ok(google_take('maps', 1), 'a map load is granted');
SELECT ok((SELECT used FROM google_usage WHERE sku = 'maps' AND day = google_day(now())) = 1,
          'and counted, on today''s Pacific date');
SELECT ok(NOT google_take('geocode', 1), 'an unknown kind is refused');
SELECT ok(NOT google_take('maps', 0) AND NOT google_take('maps', -5) AND NOT google_take('maps', 501)
          AND NOT google_take('maps', NULL),
          'and so is nothing, a negative, a giant or a missing number');
SELECT ok((SELECT used FROM google_usage WHERE sku = 'maps' AND day = google_day(now())) = 1,
          'none of which counted anything');

-- The day: 2,250 map loads, then no more today.
SELECT google_take('maps', 500) FROM generate_series(1, 4);
SELECT ok(google_take('maps', 249), 'up to the day''s quarter exactly');
SELECT ok(NOT google_take('maps', 1), 'and not one past it');
SELECT ok((SELECT used FROM google_usage WHERE sku = 'maps' AND day = google_day(now())) = 2250,
          'a refusal counts nothing');
SELECT ok(google_take('matrix_essentials', 5), 'one kind running out leaves the others alone');

-- The month: usage on other days of this month counts, last month's does not.
DELETE FROM google_usage;
INSERT INTO google_usage (day, sku, used)
SELECT CASE WHEN google_day(now()) = date_trunc('month', google_day(now()))::date + 20
            THEN date_trunc('month', google_day(now()))::date + 21
            ELSE date_trunc('month', google_day(now()))::date + 20 END,
       'matrix_pro', 4400;
INSERT INTO google_usage (day, sku, used)
VALUES ((date_trunc('month', google_day(now())) - INTERVAL '1 day')::date, 'matrix_pro', 4500);
SELECT ok(google_take('matrix_pro', 100), 'last month''s use does not count against this month');
SELECT ok(NOT google_take('matrix_pro', 1), 'this month''s does: 4,500 and no further');
SELECT ok((SELECT SUM(used) FROM google_usage
            WHERE sku = 'matrix_pro' AND day >= date_trunc('month', google_day(now()))::date) = 4500,
          'which is 90% of Google''s 5,000');

-- ---- who may ----------------------------------------------------------------
SELECT ok(NOT has_function_privilege('anon', 'public.google_take(text, integer)', 'EXECUTE'),
          'the public key cannot take, or it could spend the month');
SELECT ok(NOT has_function_privilege('authenticated', 'public.google_take(text, integer)', 'EXECUTE'),
          'nor can a signed-in visitor');
SELECT ok(has_function_privilege('service_role', 'public.google_take(text, integer)', 'EXECUTE'),
          'the listing-page function can');
SELECT ok(NOT has_function_privilege('anon', 'public.google_usage_now()', 'EXECUTE'),
          'the public key cannot read the counts');
SELECT ok(NOT has_table_privilege('anon', 'public.google_usage', 'SELECT')
          AND NOT has_table_privilege('authenticated', 'public.google_usage', 'SELECT')
          AND NOT has_table_privilege('authenticated', 'public.google_usage', 'INSERT'),
          'nor read or write the table');

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d2');
SELECT ok(raises($$SELECT * FROM google_usage_now()$$, '42501'),
          'a visitor is refused the counts');
SELECT become('00000000-0000-4000-8000-0000000000d1');
SELECT ok((SELECT used_month FROM google_usage_now() WHERE sku = 'matrix_pro') = 4500
          AND (SELECT month_cap FROM google_usage_now() WHERE sku = 'matrix_pro') = 4500,
          'Kevin reads this month against the limit');
SELECT ok((SELECT count(*) FROM google_usage_now()) = 4
          AND (SELECT used_month FROM google_usage_now() WHERE sku = 'places_text') = 0,
          'every kind, unused ones included');
SELECT ok((SELECT resets_on FROM google_usage_now() LIMIT 1)
          = (date_trunc('month', google_day(now())) + INTERVAL '1 month')::date,
          'and when it starts again');
RESET ROLE;
