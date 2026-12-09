/**
 * The client's own page for a Send listings message: /picks?k=<share_key>.
 *
 * PUBLIC. This function is the whole boundary around that link: listing_sends
 * is admin-only under RLS and has nothing for anon, so a key can be checked
 * nowhere else and the table cannot be enumerated. Two actions, both addressed
 * by the key and nothing else:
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
 *   dining  How many restaurants Google has around each home (place IDs only,
 *           which Google does not charge for). The page sends where its homes
 *           are; only homes on this message, inside Massachusetts, are asked.
 *
 *   commute How long each home is from each saved place at 8 AM on the next
 *           weekday, by car with traffic and by transit. The places are read
 *           from the row, never taken from the request.
 *
 *   Both answer `{ valid: true, configured: false }` until the
 *   GOOGLE_MAPS_SERVER_KEY secret is set, and nothing of either is stored:
 *   Google's terms allow keeping a place ID and nothing else. See
 *   _shared/googleMaps.ts for what each costs.
 *
 *   map     Asked by the page before it creates a Google map, because every
 *           map load counts against Google's free allowance: `{ ok: true }`
 *           and counted, or `{ ok: false }` and the page draws its free map.
 *
 * NOTHING IS ASKED OF GOOGLE WITHOUT A YES FROM google_take() (Kevin,
 * 2026-12-09: "I want to make sure that I don't pay"). The database counts every
 * map load, restaurant page and travel time before it happens and says no past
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
import {
  countRestaurants,
  diningUnits,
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

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const { action, key, places, homes } = await req.json();

    if (action !== 'open' && action !== 'places' && action !== 'dining' && action !== 'commute' && action !== 'map') {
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

    // ---- dining / commute ---------------------------------------------------
    if (action === 'dining' || action === 'commute') {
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

      if (action === 'dining') {
        if (!(await take(admin, 'places_text', diningUnits(points.length)))) {
          return json({ valid: true, configured: true, exhausted: true });
        }
        // One home failing (a quota, a timeout) leaves its count out, not the rest.
        const counts = await Promise.allSettled(points.map((p) => countRestaurants(googleKey, p)));
        const dining: Record<string, number> = {};
        counts.forEach((c, i) => {
          if (c.status === 'fulfilled') dining[points[i].mls] = c.value;
          else console.warn('Restaurant count failed:', c.reason instanceof Error ? c.reason.message : c.reason);
        });
        return json({ valid: true, configured: true, dining });
      }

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
