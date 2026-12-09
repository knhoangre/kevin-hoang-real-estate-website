-- Send listings: a message in Vietnamese, and what the client is looking for.
--
-- Kevin asked on 2026-12-09 for two things this table has to hold:
--
--   language    'en' or 'vi'. The text, the email AND the client's page
--               (/picks) are written in it. Saved on the message rather than
--               chosen per text, because the page is opened later, by the
--               client, and has to know. Every message so far was English.
--
--   criteria    What the client wants, as Kevin set it in the page's search:
--               the kind of home, towns, price, bedrooms, A/C, heating and so
--               on. Saved with each message so opening a client brings back
--               their search, on his phone and his laptop alike.
--               src/lib/listingFinder.ts is its contract (criteriaFrom reads
--               it back, dropping anything it does not recognise), the way
--               rentalApplication.ts is an application's. It never leaves for
--               the client's page: pageOf() in _shared/listingPage.ts is a
--               whitelist and does not name it.
--
-- RLS is unchanged (admin only). Neither column touches `clients`, so the CRM
-- filing trigger does not run when they change.

ALTER TABLE listing_sends
  ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS criteria JSONB;

ALTER TABLE listing_sends DROP CONSTRAINT IF EXISTS listing_sends_language;
ALTER TABLE listing_sends ADD CONSTRAINT listing_sends_language
  CHECK (language IN ('en', 'vi'));

ALTER TABLE listing_sends DROP CONSTRAINT IF EXISTS listing_sends_criteria;
ALTER TABLE listing_sends ADD CONSTRAINT listing_sends_criteria
  CHECK (criteria IS NULL OR (jsonb_typeof(criteria) = 'object' AND pg_column_size(criteria) < 4000));
