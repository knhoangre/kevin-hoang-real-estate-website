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
 * Every unusable key — malformed, unknown, a message since deleted — gets the
 * identical `{ valid: false }`, so this cannot be used to tell them apart.
 *
 * verify_jwt stays on: the page calls this with supabase.functions.invoke, which
 * sends the anon key (or a signed-in visitor's session) as the bearer.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.38.4';
import { cleanPlaces, isShareKey, pageOf, placesOf } from '../_shared/listingPage.ts';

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

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const { action, key, places } = await req.json();

    if (action !== 'open' && action !== 'places') {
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

    // ---- open ---------------------------------------------------------------
    const { data: row, error } = await admin
      .from('listing_sends')
      .select('id, clients, homes, note, places, created_at, open_count')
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
