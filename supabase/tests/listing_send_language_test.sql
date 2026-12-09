-- Assertions for a message's language and its saved search.
--
-- Run with: sh supabase/tests/run.sh
--
-- It runs after listing_send_page_test.sql, on the same rows, with
-- 20261210100000_listing_send_language applied on top of them.

\set ON_ERROR_STOP on

SELECT ok((SELECT bool_and(language = 'en') FROM listing_sends),
          'every message made before the migration is English');
SELECT ok((SELECT bool_and(criteria IS NULL) FROM listing_sends),
          'and has no saved search');

UPDATE listing_sends SET language = 'vi' WHERE id = '00000000-0000-4000-8000-00000000cd01';
SELECT ok((SELECT language = 'vi' FROM listing_sends WHERE id = '00000000-0000-4000-8000-00000000cd01'),
          'a message can be Vietnamese');
SELECT ok(raises($$UPDATE listing_sends SET language = 'fr'
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'and only English or Vietnamese');
SELECT ok(raises($$UPDATE listing_sends SET language = NULL
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23502'),
          'never none');

UPDATE listing_sends SET criteria = '{"kind":"sale","types":["SF"],"maxPrice":900000}'
 WHERE id = '00000000-0000-4000-8000-00000000cd01';
SELECT ok((SELECT criteria ->> 'maxPrice' = '900000' FROM listing_sends
            WHERE id = '00000000-0000-4000-8000-00000000cd01'),
          'a search is kept with the message');
SELECT ok(raises($$UPDATE listing_sends SET criteria = '["SF"]'
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'a search is an object, not a list');
SELECT ok(raises($$UPDATE listing_sends SET criteria = jsonb_build_object('towns', (SELECT jsonb_agg(repeat('x', 40)) FROM generate_series(1, 200)))
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'and a small one');

-- Neither is a change to who the message is for: the CRM filing stays asleep.
SELECT ok((SELECT count(*) FROM crm WHERE email = 'nadia@example.com') = 0,
          'Nadia''s contact is still deleted');
UPDATE listing_sends SET language = 'vi', criteria = '{"kind":"rent"}'
 WHERE id = '00000000-0000-4000-8000-00000000cc01';
SELECT ok((SELECT count(*) FROM crm WHERE email = 'nadia@example.com') = 0,
          'changing the language or the search does not run the CRM filing');

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d2');
SELECT ok((SELECT count(*) FROM listing_sends WHERE criteria IS NOT NULL) = 0,
          'a signed-in visitor still sees no messages');
RESET ROLE;
