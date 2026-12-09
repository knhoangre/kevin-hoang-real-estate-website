-- Send listings: the client's own page, at /picks?k=<share_key>.
--
-- Kevin asked on 2026-12-09 for one private link instead of a text with a link
-- per home: a page with the homes he sent, a map of them with the T, buses,
-- restaurants and highways, and a box where the client types where they need to
-- get to (work, usually) and sees how far each home is from it.
--
--   share_key   The secret in the link. 16 URL-safe characters, 96 random bits,
--               and NOT the row's id: the id is what the admin pages put in their
--               own URLs, and a key of its own can be replaced without touching
--               anything that refers to the row. Every existing message gets one
--               when this runs, because a volatile default is evaluated per row.
--
--   opened_at / open_count
--               When the client last opened the page, and how often. Written by
--               the listing-page function, which does not count the admin's own
--               opens. Kevin chose to see this; the page tells the client so.
--
--   places      What the client typed into "Where do you need to get to?": up to
--               three of {label, address, lat, lon}. Kevin chose to see these
--               too, and the page says so beside the box.
--
-- RLS IS UNCHANGED: admin only, and nothing for anon. The page reads its row
-- through the listing-page edge function under the service role, which returns
-- first names, the note and the homes, and never an email, a phone number or the
-- row's id. A SELECT policy filtered by key would let anyone enumerate the table
-- (the reason rental_application_invites has none either).
--
-- None of these touch `clients`, so trg_listing_send_people (BEFORE INSERT OR
-- UPDATE OF clients) does not run when a page is opened or a place is saved.

-- Two v4 UUIDs, six bytes from the random end of each: 96 bits with none of the
-- version or variant bits in them. gen_random_uuid() is built into Postgres 13+,
-- so this needs no extension (gen_random_bytes is pgcrypto's).
CREATE OR REPLACE FUNCTION public.listing_send_key() RETURNS TEXT
LANGUAGE sql VOLATILE AS $$
  SELECT translate(
    encode(
      substring(uuid_send(gen_random_uuid()) FROM 1 FOR 6)
        || substring(uuid_send(gen_random_uuid()) FROM 11 FOR 6),
      'base64'
    ),
    '+/', '-_'
  );
$$;

COMMENT ON FUNCTION public.listing_send_key IS
  'A new share key for listing_sends: 16 URL-safe characters, 96 random bits.';

-- A column default runs with the privileges of whoever inserts, and the admin
-- inserts as `authenticated` — so that role keeps it, or every new message would
-- fail. The public key has no reason to call it (and cannot insert anyway).
REVOKE EXECUTE ON FUNCTION public.listing_send_key() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listing_send_key() TO authenticated, service_role;

ALTER TABLE listing_sends
  ADD COLUMN IF NOT EXISTS share_key TEXT NOT NULL DEFAULT public.listing_send_key(),
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS open_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS places JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE listing_sends DROP CONSTRAINT IF EXISTS listing_sends_share_key_shape;
ALTER TABLE listing_sends ADD CONSTRAINT listing_sends_share_key_shape
  CHECK (share_key ~ '^[A-Za-z0-9_-]{16}$');

ALTER TABLE listing_sends DROP CONSTRAINT IF EXISTS listing_sends_places;
ALTER TABLE listing_sends ADD CONSTRAINT listing_sends_places CHECK (
  CASE WHEN jsonb_typeof(places) = 'array'
       THEN jsonb_array_length(places) <= 3
       ELSE FALSE END
);

CREATE UNIQUE INDEX IF NOT EXISTS listing_sends_share_key ON listing_sends (share_key);
