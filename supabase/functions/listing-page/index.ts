/**
 * The client's own page for a Send listings message: /picks?k=<share_key>.
 *
 * PUBLIC. This function is the whole boundary around that link: listing_sends
 * is admin-only under RLS and has nothing for anon, so a key can be checked
 * nowhere else and the table cannot be enumerated. Every action is addressed by
 * the key and nothing else:
 *
 *   open    The message as the page shows it — first names, Kevin's note, the
 *           homes, the places the client saved — and never an email, a phone
 *           number or the row's id (see _shared/listingPage.ts). Stamps
 *           opened_at and open_count, which Kevin sees on the message, EXCEPT
 *           when the caller is the admin: Kevin checking the page before he
 *           sends it is not the client opening it.
 *
 *   places  Saves what the client typed into "Where do you need to get to?" (at
 *           most three, each inside Massachusetts). Kevin chose to see these,
 *           and the page says so beside the box.
 *
 *   commute How long each home is from each saved place at 8 AM on the next
 *           weekday, by car with traffic and by transit. The page sends where
 *           its homes are; only homes on this message, inside Massachusetts,
 *           are asked, and the places are read from the row, never taken from
 *           the request. `{ valid: true, configured: false }` until the
 *           GOOGLE_MAPS_SERVER_KEY secret is set, and nothing of it is stored:
 *           Google's terms do not allow keeping a travel time. See
 *           _shared/googleMaps.ts for what it costs.
 *
 *   routes  The road miles and the route from each home to each saved place,
 *           worked out by this function on the roads the site stores
 *           (public/data/roads/, OpenStreetMap's roads through Overture) and
 *           KEPT in listing_send_routes: Kevin asked on 2026-12-10 for real
 *           routes instead of straight lines, and to keep them for analysis,
 *           which Google's terms do not allow and our own roads do. Same
 *           request as `commute`, and the places again come from the row. A
 *           pair already stored is read back, never worked out twice; only a
 *           route that was found is stored, so a failure is tried again on the
 *           next visit. At most MAX_ROUTES rows per message, and the work stops
 *           at BUDGET_MS with `more: true` for the page to ask again, because a
 *           function has two seconds of CPU. See _shared/roads.ts.
 *
 *   (There was a `dining` action, Google's restaurant count, until 2026-12-10.
 *   The page's restaurants are now stored on the site from Overture's open
 *   data, on either map; see src/lib/storedPlaces.ts.)
 *
 *   map     Asked by the page before it creates a Google map, because every
 *           map load counts against Google's free allowance: `{ ok: true }`
 *           and counted, or `{ ok: false }` and the page draws its free map.
 *
 * NOTHING IS ASKED OF GOOGLE WITHOUT A YES FROM google_take() (Kevin,
 * 2026-12-09: "I want to make sure that I don't pay"). The database counts every
 * map load and travel time before it happens and says no past
 * 90% of the month's free amount, or a quarter of that in a day. A no is
 * `exhausted: true`, and the page falls back to what is free, exactly as it does
 * when Google is not set up at all. A counter that cannot be reached is a no.
 *
 * Every unusable key — malformed, unknown, a message since deleted — gets the
 * identical `{ valid: false }`, so this cannot be used to tell them apart.
 *
 * verify_jwt stays on: the page calls this with supabase.functions.invoke, which
 * sends the anon key (or a signed-in visitor's session) as the bearer.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.38.4';
import { cleanHomePoints, cleanPlaces, homesOf, isShareKey, pageOf, placesOf } from '../_shared/listingPage.ts';
import { encodePolyline, parseSquare, routeAll, simplifyPath, type LoadSquare, type Square } from '../_shared/roads.ts';
import {
  matrixSku,
  matrixUnits,
  nextRushHour,
  routeMatrix,
  type GoogleSku,
  type Trip,
} from '../_shared/googleMaps.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status,
  });

/** The one refusal. Callers cannot tell these cases apart, and that is the point. */
const INVALID = { valid: false } as const;

type Db = SupabaseClient;

/**
 * Room in this month's and today's free allowance for exactly `units` of one
 * kind: true and counted, or false. An error is a false, because the one
 * outcome this exists to prevent is asking Google without having been told yes.
 */
const take = async (db: Db, sku: GoogleSku, units: number): Promise<boolean> => {
  if (units < 1) return true;
  const { data, error } = await db.rpc('google_take', { p_sku: sku, p_units: units });
  if (error) {
    console.error('The Google allowance could not be checked:', error.message);
    return false;
  }
  return data === true;
};

/* -------------------------------------------------------------------------- */
/* Our own roads                                                               */
/* -------------------------------------------------------------------------- */

/** Where the squares are served. The site, so the function and the build agree on one copy. */
const ROADS = 'https://kevinhoang.co/data/roads';

/** Rows kept per message. Twenty homes and three places are sixty; this is room for changes of mind. */
const MAX_ROUTES = 400;

/**
 * No new place is started after this long. Sixty routes took 0.7 s under Deno
 * on a laptop (2026-12-11) and a function is stopped at two seconds of CPU, so
 * a busy machine finishes in two calls rather than none.
 */
const BUDGET_MS = 800;

/** Squares kept between requests by a warm worker, cleared when the roads are refreshed. */
const SQUARES_KEPT = 600;
const squares = new Map<string, Square | null>();
let roadsRelease: string | null = null;
let releaseReadAt = 0;

/** The release in index.json, read again every ten minutes. Throws when it cannot be read. */
const currentRelease = async (): Promise<string> => {
  if (roadsRelease && Date.now() - releaseReadAt < 10 * 60_000) return roadsRelease;
  const res = await fetch(`${ROADS}/index.json`);
  if (!res.ok) throw new Error(`The roads index answered HTTP ${res.status}`);
  const index = await res.json();
  const release = typeof index?.release === 'string' ? index.release : null;
  if (!release) throw new Error('The roads index names no release');
  if (release !== roadsRelease) squares.clear();
  roadsRelease = release;
  releaseReadAt = Date.now();
  return release;
};

/** A square, or null where there is no road (a 404). Anything else THROWS, so no route is worked out on missing roads. */
const loadSquare: LoadSquare = async (key) => {
  if (squares.has(key)) return squares.get(key) ?? null;
  const res = await fetch(`${ROADS}/${key === 'major' ? 'major' : `t/${key}`}.json`);
  let square: Square | null = null;
  if (res.status === 404) {
    await res.body?.cancel();
  } else {
    if (!res.ok) throw new Error(`Road square ${key} answered HTTP ${res.status}`);
    square = parseSquare(await res.json());
    if (!square) throw new Error(`Road square ${key} could not be read`);
  }
  if (squares.size >= SQUARES_KEPT) squares.clear();
  squares.set(key, square);
  return square;
};

/** The route as stored: simplified until it fits the column (20,000 characters). */
const storedPath = (path: { lat: number; lon: number }[]): string | null => {
  for (const tolerance of [10, 30, 100, 300]) {
    const encoded = encodePolyline(simplifyPath(path, tolerance));
    if (encoded.length <= 20000) return encoded;
  }
  return null;
};

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** One home and one place, as both the stored rows and the request spell them. */
const pairKey = (mls: string, homeLat: unknown, homeLon: unknown, placeLat: unknown, placeLon: unknown) =>
  `${mls}|${Number(homeLat)}|${Number(homeLon)}|${Number(placeLat)}|${Number(placeLon)}`;

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const { action, key, places, homes } = await req.json();

    if (action !== 'open' && action !== 'places' && action !== 'commute' && action !== 'routes' && action !== 'map') {
      return json({ error: 'Unknown action' }, 400);
    }
    if (!isShareKey(key)) return json(INVALID);

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceKey) {
      console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return json({ error: 'Server configuration error' }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ---- places -------------------------------------------------------------
    if (action === 'places') {
      const cleaned = cleanPlaces(places);
      if (!cleaned) return json({ error: 'Those places could not be saved.' }, 400);

      const { data, error } = await admin
        .from('listing_sends')
        .update({ places: cleaned })
        .eq('share_key', key)
        .select('places')
        .maybeSingle();
      if (error) {
        console.error('Could not save places:', error.message);
        return json({ error: 'Those places could not be saved.' }, 500);
      }
      if (!data) return json(INVALID);
      return json({ valid: true, places: placesOf(data.places) });
    }

    // ---- map ----------------------------------------------------------------
    if (action === 'map') {
      const { data: row, error } = await admin.from('listing_sends').select('id').eq('share_key', key).maybeSingle();
      if (error) {
        console.error('Could not read the message:', error.message);
        return json({ error: 'This could not be loaded.' }, 500);
      }
      if (!row) return json(INVALID);
      return json({ valid: true, ok: await take(admin, 'maps', 1) });
    }

    // ---- commute ------------------------------------------------------------
    if (action === 'commute') {
      const { data: row, error } = await admin
        .from('listing_sends')
        .select('homes, places')
        .eq('share_key', key)
        .maybeSingle();
      if (error) {
        console.error('Could not read the message:', error.message);
        return json({ error: 'This could not be loaded.' }, 500);
      }
      if (!row) return json(INVALID);

      const points = cleanHomePoints(
        homes,
        homesOf(row.homes).map((h) => h.mlsNumber)
      );
      if (!points) return json({ error: 'Those homes are not on this page.' }, 400);

      const googleKey = Deno.env.get('GOOGLE_MAPS_SERVER_KEY');
      if (!googleKey) return json({ valid: true, configured: false });

      const saved = placesOf(row.places);
      if (saved.length === 0) return json({ valid: true, configured: true, trips: {} });
      const departAt = nextRushHour(new Date());
      // Each mode is its own allowance: drive times running out still leaves
      // transit times, and the reverse.
      const units = matrixUnits(points.length, saved.length);
      const [canDrive, canTransit] = [
        await take(admin, matrixSku('drive'), units),
        await take(admin, matrixSku('transit'), units),
      ];
      if (!canDrive && !canTransit) return json({ valid: true, configured: true, exhausted: true });
      // A mode with no allowance left is not asked, and its times are blank.
      const [drive, transit] = await Promise.allSettled([
        canDrive ? routeMatrix(googleKey, points, saved, 'drive', departAt) : Promise.resolve(null),
        canTransit ? routeMatrix(googleKey, points, saved, 'transit', departAt) : Promise.resolve(null),
      ]);
      for (const result of [drive, transit]) {
        if (result.status === 'rejected') {
          console.warn('Travel times failed:', result.reason instanceof Error ? result.reason.message : result.reason);
        }
      }
      // By home, then by place in the order the page holds them.
      const trips: Record<string, { drive: Trip | null; transit: Trip | null }[]> = {};
      points.forEach((p, i) => {
        trips[p.mls] = saved.map((_, j) => ({
          drive: drive.status === 'fulfilled' && drive.value ? drive.value[i][j] : null,
          transit: transit.status === 'fulfilled' && transit.value ? transit.value[i][j] : null,
        }));
      });
      return json({
        valid: true,
        configured: true,
        departAt: departAt.toISOString(),
        // A mode left out for want of allowance, so the page does not read its
        // blanks as "no route".
        asked: { drive: canDrive, transit: canTransit },
        // Which places these are for, so a page whose places changed since it
        // asked does not put Work's times under School.
        places: saved.map((p) => `${p.lat},${p.lon}`),
        trips,
      });
    }

    // ---- routes -------------------------------------------------------------
    if (action === 'routes') {
      const { data: row, error } = await admin
        .from('listing_sends')
        .select('id, homes, places')
        .eq('share_key', key)
        .maybeSingle();
      if (error) {
        console.error('Could not read the message:', error.message);
        return json({ error: 'This could not be loaded.' }, 500);
      }
      if (!row) return json(INVALID);

      const points = cleanHomePoints(
        homes,
        homesOf(row.homes).map((h) => h.mlsNumber)
      );
      if (!points) return json({ error: 'Those homes are not on this page.' }, 400);

      const saved = placesOf(row.places);
      const signature = saved.map((p) => `${p.lat},${p.lon}`);
      if (saved.length === 0) return json({ valid: true, places: signature, routes: {} });

      const { data: stored, error: readError } = await admin
        .from('listing_send_routes')
        .select('mls, home_lat, home_lon, place_lat, place_lon, miles, path')
        .eq('send_id', row.id)
        .limit(MAX_ROUTES * 2);
      if (readError) {
        console.error('Could not read the stored routes:', readError.message);
        return json({ error: 'This could not be loaded.' }, 500);
      }
      const found = new Map<string, { miles: number; path: string }>();
      for (const r of stored ?? []) {
        found.set(pairKey(r.mls, r.home_lat, r.home_lon, r.place_lat, r.place_lon), {
          miles: Number(r.miles),
          path: r.path,
        });
      }

      let room = MAX_ROUTES - (stored?.length ?? 0);
      let more = false;
      const started = Date.now();
      for (const place of saved) {
        const missing = points.filter((p) => !found.has(pairKey(p.mls, p.lat, p.lon, place.lat, place.lon)));
        if (missing.length === 0) continue;
        if (room <= 0) break;
        if (Date.now() - started > BUDGET_MS) {
          more = true;
          break;
        }
        let release: string;
        let trips: Awaited<ReturnType<typeof routeAll>>;
        try {
          release = await currentRelease();
          trips = await routeAll(
            loadSquare,
            place,
            missing.slice(0, room).map((p) => ({ id: p.mls, point: p }))
          );
        } catch (err) {
          // Roads that could not be read: the page keeps its straight lines and
          // the next visit tries again.
          console.warn('Routes could not be worked out:', err instanceof Error ? err.message : err);
          break;
        }
        const rows = [];
        for (const p of missing) {
          const trip = trips.get(p.mls);
          const path = trip ? storedPath(trip.path) : null;
          if (!trip || !path) continue;
          const miles = round(trip.miles, 2);
          rows.push({
            send_id: row.id,
            mls: p.mls,
            home_lat: p.lat,
            home_lon: p.lon,
            place_lat: place.lat,
            place_lon: place.lon,
            miles,
            free_flow_minutes: round(trip.minutes, 1),
            path,
            roads_release: release,
          });
          found.set(pairKey(p.mls, p.lat, p.lon, place.lat, place.lon), { miles, path });
        }
        if (rows.length > 0) {
          // A second tab working out the same pair at the same moment is not an error.
          const { error: writeError } = await admin.from('listing_send_routes').upsert(rows, {
            onConflict: 'send_id,mls,home_lat,home_lon,place_lat,place_lon',
            ignoreDuplicates: true,
          });
          if (writeError) console.error('Could not keep the routes:', writeError.message);
        }
        room -= rows.length;
      }

      const routes: Record<string, ({ miles: number; path: string } | null)[]> = {};
      for (const p of points) {
        routes[p.mls] = saved.map((place) => found.get(pairKey(p.mls, p.lat, p.lon, place.lat, place.lon)) ?? null);
      }
      return json({ valid: true, places: signature, routes, ...(more ? { more: true } : {}) });
    }

    // ---- open ---------------------------------------------------------------
    const { data: row, error } = await admin
      .from('listing_sends')
      .select('id, clients, homes, note, places, language, created_at, open_count')
      .eq('share_key', key)
      .maybeSingle();
    if (error) {
      console.error('Could not read the message:', error.message);
      return json({ error: 'This page could not be loaded.' }, 500);
    }
    if (!row) return json(INVALID);

    // Kevin's own opens are not counted. The bearer is the anon key unless the
    // visitor is signed in; is_admin comes from auth, never from the request.
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    let isAdmin = false;
    if (jwt) {
      const { data } = await admin.auth.getUser(jwt);
      isAdmin = data?.user?.app_metadata?.is_admin === true;
    }

    if (!isAdmin) {
      // Read, then written: two opens in the same instant counting as one is not
      // worth a function. A failed stamp never costs the client the page.
      const { error: stampError } = await admin
        .from('listing_sends')
        .update({ opened_at: new Date().toISOString(), open_count: (row.open_count ?? 0) + 1 })
        .eq('id', row.id);
      if (stampError) console.error('Could not stamp the open:', stampError.message);
    }

    return json(pageOf(row));
  } catch (err) {
    console.error('listing-page failed:', err instanceof Error ? err.message : err);
    return json({ error: 'This page could not be loaded.' }, 500);
  }
});
