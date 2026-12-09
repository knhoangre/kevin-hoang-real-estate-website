-- Assertions for the client's own page (/picks?k=<share_key>): the key every
-- message carries, and the two things the page writes back.
--
-- Run with: sh supabase/tests/run.sh
--
-- It runs after listing_sends_test.sql AND after 20261209100000_listing_send_page
-- is applied on top of that file's rows, so the messages made there stand in for
-- the ones that existed before the migration.

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- Every message has a key, old and new
-- ---------------------------------------------------------------------------

SELECT ok((SELECT count(*) FROM listing_sends) >= 5, 'the earlier file''s messages are here');
SELECT ok((SELECT bool_and(share_key ~ '^[A-Za-z0-9_-]{16}$') FROM listing_sends),
          'every message made before the migration got a 16-character URL-safe key');
SELECT ok((SELECT count(DISTINCT share_key) = count(*) FROM listing_sends),
          'and no two share one');

SELECT ok((SELECT count(DISTINCT k) = 2000 FROM (SELECT public.listing_send_key() AS k
                                                   FROM generate_series(1, 2000)) keys),
          'two thousand keys in a row are all different');
SELECT ok((SELECT bool_and(public.listing_send_key() ~ '^[A-Za-z0-9_-]{16}$')
             FROM generate_series(1, 200)),
          'and every one is the shape the page accepts');

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------

SELECT ok(NOT has_function_privilege('anon', 'public.listing_send_key()', 'EXECUTE'),
          'the public key cannot call the key function');
SELECT ok(has_function_privilege('authenticated', 'public.listing_send_key()', 'EXECUTE'),
          'the admin''s role can, since a column default runs as whoever inserts');
SELECT ok(NOT has_table_privilege('anon', 'public.listing_sends', 'SELECT'),
          'the public key still cannot read the table');

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d1');
INSERT INTO listing_sends (id, homes) VALUES (
  '00000000-0000-4000-8000-00000000cd01', '[{"mlsNumber":"73000001"}]'
);
RESET ROLE;
SELECT ok((SELECT share_key ~ '^[A-Za-z0-9_-]{16}$' FROM listing_sends
            WHERE id = '00000000-0000-4000-8000-00000000cd01'),
          'a message the admin makes through RLS gets a key');

SET ROLE authenticated;
SELECT become('00000000-0000-4000-8000-0000000000d2');
SELECT ok((SELECT count(*) FROM listing_sends WHERE share_key IS NOT NULL) = 0,
          'a signed-in visitor still sees no messages, keys or otherwise');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- What the page writes back
-- ---------------------------------------------------------------------------

SELECT ok((SELECT open_count = 0 AND opened_at IS NULL AND places = '[]'::jsonb
             FROM listing_sends WHERE id = '00000000-0000-4000-8000-00000000cd01'),
          'a new message has not been opened and has no places');

SELECT ok(raises($$UPDATE listing_sends SET share_key = 'short'
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'a key the page could never accept is refused');
SELECT ok(raises($$UPDATE listing_sends
                      SET share_key = (SELECT share_key FROM listing_sends
                                        WHERE id = '00000000-0000-4000-8000-00000000cc01')
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23505'),
          'two messages cannot share a key');

SELECT ok(raises($$UPDATE listing_sends SET places = '[{},{},{},{}]'
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'a client can keep three places, not four');
SELECT ok(raises($$UPDATE listing_sends SET places = '{"label":"Work"}'
                    WHERE id = '00000000-0000-4000-8000-00000000cd01'$$, '23514'),
          'places must be a list');

-- Opening the page and saving a place are not edits to who the message is for:
-- with Nadia's contact deleted (listing_sends_test.sql did that), neither may
-- bring her back.
SELECT ok((SELECT count(*) FROM crm WHERE email = 'nadia@example.com') = 0,
          'Nadia''s contact is still deleted');
UPDATE listing_sends
   SET opened_at = NOW(), open_count = open_count + 1,
       places = '[{"label":"Work","address":"1 Main St, Boston","lat":42.36,"lon":-71.06}]'
 WHERE id = '00000000-0000-4000-8000-00000000cc01';
SELECT ok((SELECT count(*) FROM crm WHERE email = 'nadia@example.com') = 0,
          'opening the page and saving a place do not run the CRM filing');
SELECT ok((SELECT open_count = 1 AND places -> 0 ->> 'label' = 'Work' FROM listing_sends
            WHERE id = '00000000-0000-4000-8000-00000000cc01'),
          'and both are kept');
