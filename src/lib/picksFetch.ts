/**
 * The client's own page for a Send listings message: everything it asks, and
 * nothing it decides. picks.ts is where the decisions are, and is checked.
 *
 *   listing-page   our edge function: the message behind a key, and saving the
 *                  places the client types (_shared/listingPage.ts says what leaves)
 *   idx_listings   the homes, live, through listingsByMls (public, as on /search)
 *   idx_geocodes   where each home is; the Commonwealth's locator for the rest
 *   MBTA           the lines, the stations, and the buses near each home
 *   our own site   restaurants and cafés, stored from Overture's open places
 *                  data (storedPlaces.ts), one small file per map square
 *   MassGIS        the highway exits near each home
 *   Google         travel times, when the site has a Google key, asked through
 *                  listing-page (the server key never leaves it)
 *
 * Each of the last four may fail by itself, and the page shows what came back.
 *
 * THE MBTA ALLOWS 20 REQUESTS A MINUTE WITHOUT A KEY (measured 2026-12-09), and
 * its CORS headers do not expose x-ratelimit-*, so the page cannot read how many
 * it has left. It keeps its own count instead: at most 18 in any sixty seconds,
 * and a refusal (429) waits and tries again. The lines and the stations are two
 * requests; each home is two more (its stops, then the routes at them). Eight
 * homes fit in the first minute and the rest fill in after it. A free MBTA key
 * would lift the limit to 1,000 a minute if that is ever needed.
 */
import { supabase } from '@/integrations/supabase/client';
import { listingsByMls } from '@/lib/favorites';
import type { IdxListing } from '@/lib/idxSearch';
import { INTERCHANGES, locate, within } from '@/lib/aroundFetch';
import type { ArcFeature, LatLon, MbtaStop } from '@/lib/around';
import { DINING_PATH, parseTile, tilesAround, type StoredPlace } from '@/lib/storedPlaces';
import { addressKey } from '@/lib/valuation';
import {
  GOOGLE_HOMES_MAX,
  NEAR,
  isLang,
  placesFrom,
  routesFor,
  tripsFor,
  type ClientPlace,
  type Lang,
  type RoadRoute,
  type TripPair,
  type MbtaBusStop,
  type MbtaPatterns,
  type MbtaRoute,
} from '@/lib/picks';

/* -------------------------------------------------------------------------- */
/* The message                                                                 */
/* -------------------------------------------------------------------------- */

/** A home as the message saved it: what the page draws for one that has left the feed. */
export interface PicksHome {
  mlsNumber: string;
  address: string;
  town: string;
  state: string;
  zip: string;
}

export interface Picks {
  names: string[];
  note: string | null;
  homes: PicksHome[];
  places: ClientPlace[];
  /** The message's language: the page is written in it. */
  language: Lang;
  madeAt: string;
}

/** Null for any link that does not work — the function will not say why, on purpose. */
const call = async (body: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
  const { data, error } = await supabase.functions.invoke('listing-page', { body });
  if (error) {
    // The same digging as marketEmail.ts: a refusal keeps its reason on `context`.
    const context = (error as { context?: unknown }).context;
    let reason: string | null = null;
    if (context instanceof Response) {
      const parsed = (await context.clone().json().catch(() => null)) as { error?: unknown } | null;
      if (typeof parsed?.error === 'string') reason = parsed.error;
    }
    throw new Error(reason ?? 'Something went wrong. Please try again.');
  }
  const answer = data as Record<string, unknown> | null;
  return answer && answer.valid === true ? answer : null;
};

export const openPicks = async (key: string): Promise<Picks | null> => {
  const answer = await call({ action: 'open', key });
  if (!answer) return null;
  return {
    names: Array.isArray(answer.names) ? answer.names.filter((n): n is string => typeof n === 'string') : [],
    note: typeof answer.note === 'string' ? answer.note : null,
    homes: Array.isArray(answer.homes) ? (answer.homes as PicksHome[]) : [],
    places: placesFrom(answer.places),
    language: isLang(answer.language) ? answer.language : 'en',
    madeAt: typeof answer.madeAt === 'string' ? answer.madeAt : '',
  };
};

/** Saves the places, and returns them as the server kept them. Null for a dead link. */
export const savePlaces = async (key: string, places: ClientPlace[]): Promise<ClientPlace[] | null> => {
  const answer = await call({ action: 'places', key, places });
  return answer ? placesFrom(answer.places) : null;
};

/** The homes, live: price and status as they are today. */
export const liveHomes = (mls: string[]): Promise<Map<string, IdxListing>> => listingsByMls(mls);

/* -------------------------------------------------------------------------- */
/* Where each home is                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A point for each home, by MLS number. The geocode table first (one request
 * for all of them), then the Commonwealth's locator for what it does not have:
 * the backfill skips rentals, and a listing newer than its last run is not in
 * it yet — and those are exactly the homes Kevin sends. Massachusetts only, as
 * the locator is; a home with no point is simply not on the map.
 */
export const homePoints = async (
  listings: Pick<IdxListing, 'mls_number' | 'address' | 'town' | 'state' | 'zip'>[],
  /** How many may go to the locator. Kevin's search can return fifty at once. */
  lookups = Number.POSITIVE_INFINITY
): Promise<Map<string, LatLon>> => {
  const out = new Map<string, LatLon>();
  const keyOf = new Map(
    listings.map((l) => [l.mls_number, addressKey(l.address, l.town, l.state, l.zip)] as const)
  );
  const keys = [...new Set(keyOf.values())];
  if (keys.length > 0) {
    const { data, error } = await supabase
      .from('idx_geocodes')
      .select('address_key, lat, lon')
      .in('address_key', keys);
    if (error) console.warn('Could not read the geocodes:', error.message);
    const byKey = new Map(
      (data ?? []).flatMap((row) =>
        row.lat !== null && row.lon !== null ? [[row.address_key, { lat: row.lat, lon: row.lon }] as const] : []
      )
    );
    for (const [mls, key] of keyOf) {
      const point = byKey.get(key);
      if (point) out.set(mls, point);
    }
  }

  const missing = listings
    .filter((l) => !out.has(l.mls_number) && (l.state ?? 'MA').toUpperCase() === 'MA' && l.address && l.town)
    .slice(0, lookups);
  const found = await Promise.allSettled(
    missing.map((l) => locate(l.address ?? '', `${l.town}, MA ${l.zip ?? ''}`.trim()))
  );
  found.forEach((result, i) => {
    if (result.status === 'fulfilled' && result.value) out.set(missing[i].mls_number, result.value);
  });
  return out;
};

/* -------------------------------------------------------------------------- */
/* The MBTA, within its limit                                                  */
/* -------------------------------------------------------------------------- */

const MBTA = 'https://api-v3.mbta.com';
const MBTA_BUDGET = 18;
const MBTA_WINDOW_MS = 60_000;
const sent: number[] = [];
let queue: Promise<unknown> = Promise.resolve();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until a request would be the 18th or fewer in the last minute. */
const takeTurn = async (): Promise<void> => {
  for (;;) {
    const now = Date.now();
    while (sent.length > 0 && now - sent[0] >= MBTA_WINDOW_MS) sent.shift();
    if (sent.length < MBTA_BUDGET) {
      sent.push(now);
      return;
    }
    await sleep(MBTA_WINDOW_MS - (now - sent[0]) + 50);
  }
};

/**
 * One MBTA request, in turn. Requests go one at a time so the count is honest;
 * a 429 (another tab, or the count being wrong) waits twenty seconds and tries
 * again, three times.
 */
const mbta = <T,>(path: string, params: Record<string, string>): Promise<T> => {
  const url = `${MBTA}${path}?${new URLSearchParams(params)}`;
  const run = async (): Promise<T> => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await takeTurn();
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (response.status === 429) {
        await sleep(20_000);
        continue;
      }
      if (!response.ok) throw new Error(`The MBTA answered ${response.status}`);
      return (await response.json()) as T;
    }
    throw new Error('The MBTA is busy. Try again in a minute.');
  };
  const turn = queue.then(run, run);
  queue = turn.catch(() => undefined);
  return turn;
};

/**
 * Every rapid-transit and commuter-rail route, by id. Listed, because
 * /route_patterns cannot be filtered by kind of route; the ids have been stable
 * for years (the Green Line Extension reused Green-D and Green-E). A new line
 * would need adding here, and would simply be missing from the map until then.
 */
const RAIL_ROUTES = [
  'Red', 'Mattapan', 'Orange', 'Blue', 'Green-B', 'Green-C', 'Green-D', 'Green-E',
  'CR-Fairmount', 'CR-Fitchburg', 'CR-Worcester', 'CR-Franklin', 'CR-Greenbush', 'CR-Haverhill',
  'CR-Kingston', 'CR-Lowell', 'CR-Needham', 'CR-NewBedford', 'CR-Newburyport', 'CR-Providence',
];

/** Every line's shape, colour and name: one request, about 160 KB. */
export const fetchTransitLines = (): Promise<MbtaPatterns> =>
  mbta<MbtaPatterns>('/route_patterns', {
    'filter[route]': RAIL_ROUTES.join(','),
    'filter[canonical]': 'true',
    include: 'representative_trip.shape,route',
    'fields[shape]': 'polyline',
    'fields[trip]': 'headsign',
    'fields[route_pattern]': 'direction_id',
    'fields[route]': 'color,long_name,short_name,type',
  });

/** Every subway, light-rail and commuter-rail platform: one request, about 210 KB. */
export const fetchRailPlatforms = async (): Promise<MbtaStop[]> =>
  (
    await mbta<{ data?: MbtaStop[] }>('/stops', {
      'filter[route_type]': '0,1,2',
      'fields[stop]': 'name,description,latitude,longitude,vehicle_type',
    })
  ).data ?? [];

/** Degrees, which is how the MBTA measures a radius: a touch over NEAR.busMiles. */
const BUS_RADIUS_DEGREES = '0.006';

/** The bus stops near a home, and every route that stops at them. Two requests. */
export const fetchBuses = async (home: LatLon): Promise<{ stops: MbtaBusStop[]; routes: MbtaRoute[] }> => {
  const stops =
    (
      await mbta<{ data?: MbtaBusStop[] }>('/stops', {
        'filter[latitude]': String(home.lat),
        'filter[longitude]': String(home.lon),
        'filter[radius]': BUS_RADIUS_DEGREES,
        'filter[route_type]': '3',
        'fields[stop]': 'name,latitude,longitude',
        'page[limit]': '40',
      })
    ).data ?? [];
  if (stops.length === 0) return { stops, routes: [] };
  const routes =
    (
      await mbta<{ data?: MbtaRoute[] }>('/routes', {
        'filter[stop]': stops.map((s) => s.id).join(','),
        'fields[route]': 'short_name,long_name,type',
      })
    ).data ?? [];
  return { stops, routes };
};

/* -------------------------------------------------------------------------- */
/* Restaurants and highway exits                                               */
/* -------------------------------------------------------------------------- */

/** Squares already asked for on this visit: homes near each other share them. */
const squares = new Map<string, Promise<StoredPlace[]>>();

const square = (key: string): Promise<StoredPlace[]> => {
  let asked = squares.get(key);
  if (!asked) {
    asked = fetch(`${DINING_PATH}/${key}.json`).then(async (res) => {
      // A square with no restaurant in it has no file. (A dev server answers a
      // missing file with the app's own page, which is not JSON either.)
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`Restaurants: HTTP ${res.status}`);
      if (!(res.headers.get('content-type') ?? '').includes('json')) return [];
      return parseTile(await res.json());
    });
    // A failure is not kept, so the next home asks again.
    asked.catch(() => squares.delete(key));
    squares.set(key, asked);
  }
  return asked;
};

/** Every stored restaurant and café in the squares within `miles` of the home. */
export const fetchStoredDining = async (home: LatLon, miles: number): Promise<StoredPlace[]> =>
  (await Promise.all(tilesAround(home, miles).map(square))).flat();

/** Every highway exit within NEAR.highwayMiles. */
export const fetchExits = (home: LatLon): Promise<ArcFeature[]> =>
  within(INTERCHANGES, home, NEAR.highwayMiles, 'CORRIDOR,EXIT_NUM,JUNCTION');

/* -------------------------------------------------------------------------- */
/* Google: travel times                                                        */
/* -------------------------------------------------------------------------- */

/** Where the page has placed its homes, as listing-page takes them (at most 20). */
export interface HomeAt {
  mls: string;
  lat: number;
  lon: number;
}

export { GOOGLE_HOMES_MAX };

/**
 * Asked before the page creates a Google map: every map load counts against
 * Google's free allowance, and the server's counter says whether this one fits
 * (Kevin, 2026-12-09: "I want to make sure that I don't pay"). False — and the
 * page draws its free map — for a no, a dead link, or no answer at all: asking
 * Google without a yes is the one thing this exists to prevent.
 */
export const reserveGoogleMap = async (key: string): Promise<boolean> => {
  try {
    const answer = await call({ action: 'map', key });
    return answer?.ok === true;
  } catch {
    return false;
  }
};

/**
 * Each home's rush-hour drive and transit time to each saved place, by MLS
 * number, in the order of `places`. Null when the server has no Google key yet,
 * when this month's free travel times are spent, or when its answer is for a
 * different set of places than the page now has. A mode whose own allowance is
 * spent comes back blank while the other still has its times.
 */
export const fetchTrips = async (
  key: string,
  homes: HomeAt[],
  places: ClientPlace[]
): Promise<{ trips: Record<string, (TripPair | null)[]>; departAt: string | null } | null> => {
  const answer = await call({ action: 'commute', key, homes: homes.slice(0, GOOGLE_HOMES_MAX) });
  if (!answer) throw new Error('This page could not be loaded.');
  if (answer.configured !== true || answer.exhausted === true) return null;
  const trips = tripsFor(answer, places);
  if (!trips) return null;
  return { trips, departAt: typeof answer.departAt === 'string' ? answer.departAt : null };
};

/** How many times the page asks again while the server says it has more to work out. */
const ROUTE_ROUNDS = 4;

/**
 * Each home's road miles and route to each saved place, by MLS number, in the
 * order of `places`: worked out by the site on its own roads and kept, so a
 * second visit reads them back. The server stops at a time limit and says
 * `more`; this asks again until it has everything or ROUTE_ROUNDS is spent.
 * Null when the answer is for other places than the page now has.
 */
export const fetchRoutes = async (
  key: string,
  homes: HomeAt[],
  places: ClientPlace[]
): Promise<Record<string, (RoadRoute | null)[]> | null> => {
  let routes: Record<string, (RoadRoute | null)[]> | null = null;
  for (let round = 0; round < ROUTE_ROUNDS; round++) {
    const answer = await call({ action: 'routes', key, homes: homes.slice(0, GOOGLE_HOMES_MAX) });
    if (!answer) throw new Error('This page could not be loaded.');
    routes = routesFor(answer, places);
    if (!routes || answer.more !== true) break;
  }
  return routes;
};
