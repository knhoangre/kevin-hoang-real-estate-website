-- Assertions for the road routes kept for a client's /picks page.
--
-- Run with: sh supabase/tests/run.sh
--
-- It runs after google_usage_test.sql, so `ok`, `raises` and `become` exist,
-- and the admin is …d1 and a signed-in visitor …d2. It makes its own message,
-- …cd77, and deletes it at the end.

\set ON_ERROR_STOP on

INSERT INTO listing_sends (id, homes) VALUES ('00000000-0000-4000-8000-00000000cd77', '[{"mlsNumber":"73000001"}]');

-- ---- who may do what ----------------------------------------------------------
SELECT ok(NOT has_table_privilege('anon', 'public.listing_send_routes', 'SELECT')
          AND NOT has_table_privilege('anon', 'public.listing_send_routes', 'INSERT'),
          'the public key can neither read nor write routes');
SELECT ok(NOT has_table_privilege('authenticated', 'public.listing_send_routes', 'INSERT')
          AND NOT has_table_privilege('authenticated', 'public.listing_send_routes', 'UPDATE')
          AND NOT has_table_privilege('authenticated', 'public.listing_send_routes', 'DELETE'),
          'nor can a signed-in account write one, the admin''s included');

-- The function writes as the service role, which on Supabase skips RLS (the
-- stand-in role here does not, so the row goes in as the owner).
SELECT ok(has_table_privilege('service_role', 'public.listing_send_routes', 'INSERT')
          AND has_table_privilege('service_role', 'public.listing_send_routes', 'SELECT'),
          'the service role may read and write them');
INSERT INTO listing_send_routes (send_id, mls, home_lat, home_lon, place_lat, place_lon, miles, free_flow_minutes, path, roads_release)
VALUES ('00000000-0000-4000-8000-00000000cd77', '73000001', 42.32968, -71.19252, 42.35541, -71.05703, 9.70, 18.6, '_p~iF~ps|U_ulLnnqC', '2026-11-18.0');
SELECT ok((SELECT count(*) FROM listing_send_routes) = 1, 'a route is kept');
SELECT ok(raises($$INSERT INTO listing_send_routes (send_id, mls, home_lat, home_lon, place_lat, place_lon, miles, free_flow_minutes, path, roads_release)
                   VALUES ('00000000-0000-4000-8000-00000000cd77', '73000001', 42.32968, -71.19252, 42.35541, -71.05703, 9.71, 18.6, 'x', 'r')$$, '23505'),
          'the same home and place on the same message is kept once');
SELECT ok(raises($$INSERT INTO listing_send_routes (send_id, mls, home_lat, home_lon, place_lat, place_lon, miles, free_flow_minutes, path, roads_release)
                   VALUES ('00000000-0000-4000-8000-00000000cd77', '73000001', 42.3, -71.1, 42.35, -71.05, -1, 1, 'x', 'r')$$, '23514'),
          'and no route is negative');

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d2');
SELECT ok((SELECT count(*) FROM listing_send_routes) = 0, 'a signed-in visitor sees no routes');
RESET ROLE;

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d1');
SELECT ok((SELECT miles = 9.70 FROM listing_send_routes WHERE mls = '73000001'), 'Kevin reads them');
SELECT ok(raises($$DELETE FROM listing_send_routes$$, '42501'), 'and cannot change them');
RESET ROLE;

-- ---- kept with the message, gone with it --------------------------------------
UPDATE listing_sends SET places = '[]'::jsonb WHERE id = '00000000-0000-4000-8000-00000000cd77';
SELECT ok((SELECT count(*) FROM listing_send_routes) = 1, 'removing the client''s places keeps the routes');
DELETE FROM listing_sends WHERE id = '00000000-0000-4000-8000-00000000cd77';
SELECT ok((SELECT count(*) FROM listing_send_routes) = 0, 'deleting the message deletes its routes');
