-- Road routes from each home on a client's /picks page to each place they saved.
--
-- Kevin, 2026-12-10: "Is there any possible way to create something to generate
-- the route and the miles to get from one place to another? The straight line
-- method is not great. I think we should keep the data ... we can use the data
-- to do some analysis." The listing-page function works each route out on the
-- roads the site stores (public/data/roads, OpenStreetMap through Overture,
-- supabase/functions/_shared/roads.ts) the first time a page asks for it, and
-- keeps it here: the next visit reads it back, and Kevin has every one of them.
--
-- Unlike Google's travel times, these may be kept: they are worked out by this
-- site from open data (ODbL), not returned by a service whose terms forbid it.
--
--   miles               road miles, including the few feet from the address to
--                       the street at each end
--   free_flow_minutes   the time on the roads at their limits, with no traffic.
--                       Kept for analysis; the page shows miles only (Kevin
--                       chose Google's own times over one without traffic,
--                       2026-12-09).
--   path                the route as an encoded polyline (five decimals), from
--                       the home to the place, simplified to within ten meters
--   roads_release       the Overture release the roads came from
--
-- A route is KEPT when the client removes the place (that is Kevin's "keep the
-- data"), and deleted with its message: deleting a message deletes it.
--
-- Only the function writes here, under the service role, and only a route it
-- actually found: a failure is not stored, so the next visit tries again.
-- Kevin reads it; nobody else can.

CREATE TABLE IF NOT EXISTS public.listing_send_routes (
  send_id UUID NOT NULL REFERENCES public.listing_sends (id) ON DELETE CASCADE,
  mls TEXT NOT NULL,
  home_lat NUMERIC(8, 5) NOT NULL,
  home_lon NUMERIC(8, 5) NOT NULL,
  place_lat NUMERIC(8, 5) NOT NULL,
  place_lon NUMERIC(8, 5) NOT NULL,
  miles NUMERIC(7, 2) NOT NULL CHECK (miles >= 0),
  free_flow_minutes NUMERIC(6, 1) NOT NULL CHECK (free_flow_minutes >= 0),
  path TEXT NOT NULL CHECK (length(path) <= 20000),
  roads_release TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (send_id, mls, home_lat, home_lon, place_lat, place_lon)
);

COMMENT ON TABLE public.listing_send_routes IS
  'Road routes from a /picks page''s homes to the places its client saved, worked out on the site''s own roads. Written by the listing-page function; read by the admin.';

ALTER TABLE public.listing_send_routes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin reads routes" ON public.listing_send_routes;
CREATE POLICY "Admin reads routes"
  ON public.listing_send_routes
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- Read by the admin through the policy above; written by nobody but the
-- function. RLS is the row lock, and these grants are the second.
REVOKE ALL ON public.listing_send_routes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.listing_send_routes TO authenticated;
GRANT ALL ON public.listing_send_routes TO service_role;
