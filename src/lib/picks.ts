/**
 * The client's own page for a Send listings message (/picks?k=<key>): everything
 * that decides anything, and nothing that asks. PURE — no network, no DOM — so
 * `node scripts/picks-check.ts` runs it against answers worked out by hand, the
 * way around.ts and valuation.ts are checked. picksFetch.ts does the asking.
 *
 * WHAT THE PAGE SAYS ABOUT A HOME IS NAMES AND DISTANCES, the booklet's rule (see
 * "Around the home" in CLAUDE.md): the nearest station, the buses, the nearest
 * highway exits, how many restaurants are close, and how far the places the
 * client typed are. Never a school, a ranking or a word about who lives there.
 * Every distance is STRAIGHT-LINE and the page says so; how long the drive or the
 * ride takes is Google Maps' to say, one tap away (`commuteUrls`).
 */
import {
  formatMiles,
  highwaysFrom,
  milesBetween,
  transitFrom,
  type ArcFeature,
  type LatLon,
  type MbtaStop,
  type Place,
} from './around.ts';

export type { LatLon, Place };

/**
 * The page's language: the message's, chosen by Kevin (2026-12-09). Station,
 * street and line names stay as they are written on the signs; the words around
 * them, and the miles, are translated.
 */
export type Lang = 'en' | 'vi';

export const isLang = (value: unknown): value is Lang => value === 'en' || value === 'vi';

/** "0.4 mi" as the page writes it: "0.4 dặm" in Vietnamese, "dưới 0.1 dặm" for very near. */
export const localMiles = (text: string, lang: Lang): string =>
  lang === 'vi' ? text.replace(/^under /, 'dưới ').replace(/\bmi\b/g, 'dặm') : text;

/** Miles as a number, in the page's language. */
export const milesText = (miles: number, lang: Lang = 'en'): string => localMiles(formatMiles(miles), lang);

/* -------------------------------------------------------------------------- */
/* Who it is for                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The link Kevin copies, the same one the text and the email carry: a mirror of
 * `pageUrl` in the listing-page function's module, and picks-check compares the
 * two. The www host because every other link this site mails out uses it.
 */
export const picksUrl = (key: string): string => `https://www.kevinhoang.co/picks?k=${key}`;

/** "Tammy", "Tammy and Matthew", "Tammy, Matthew and Linh" ("và" in Vietnamese). */
export const joinNames = (names: string[], lang: Lang = 'en'): string =>
  names.length <= 1
    ? names[0] ?? ''
    : `${names.slice(0, -1).join(', ')} ${lang === 'vi' ? 'và' : 'and'} ${names[names.length - 1]}`;

/** The page's h1. First names only: that is all the page is ever sent. */
export const pageHeading = (names: string[], lang: Lang = 'en'): string =>
  lang === 'vi'
    ? names.length > 0
      ? `Nhà chọn cho ${joinNames(names, lang)}`
      : 'Nhà chọn cho anh/chị'
    : names.length > 0
      ? `Homes for ${joinNames(names)}`
      : 'Homes for you';

/* -------------------------------------------------------------------------- */
/* The places a client types                                                   */
/* -------------------------------------------------------------------------- */

export const MAX_PLACES = 3;
export const MAX_LABEL = 40;

/**
 * Massachusetts, with a little room. A DELIBERATE MIRROR of PLACE_BOUNDS in
 * supabase/functions/_shared/listingPage.ts, which refuses anything outside it;
 * picks-check.ts asserts the two agree.
 */
export const PLACE_BOUNDS = { south: 41.2, north: 42.9, west: -73.6, east: -69.9 } as const;

export const inPlaceBounds = (p: LatLon): boolean =>
  p.lat >= PLACE_BOUNDS.south &&
  p.lat <= PLACE_BOUNDS.north &&
  p.lon >= PLACE_BOUNDS.west &&
  p.lon <= PLACE_BOUNDS.east;

export interface ClientPlace {
  /** What the client called it: "Work", "Mom's". May be blank. */
  label: string;
  /** As the address box gave it: "1 Main St, Boston, MA 02129". */
  address: string;
  lat: number;
  lon: number;
}

/** "Work", or the street when there is no label. */
export const placeName = (place: ClientPlace): string =>
  place.label.trim() || place.address.split(',')[0].trim() || place.address;

/** Stored or returned places, read defensively: the shape the server keeps. */
export const placesFrom = (raw: unknown): ClientPlace[] =>
  (Array.isArray(raw) ? raw : [])
    .flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const e = entry as Record<string, unknown>;
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') return [];
      if (!inPlaceBounds({ lat: e.lat, lon: e.lon })) return [];
      const address = typeof e.address === 'string' ? e.address.trim() : '';
      if (!address) return [];
      const label = typeof e.label === 'string' ? e.label.trim().slice(0, MAX_LABEL) : '';
      return [{ label, address, lat: e.lat, lon: e.lon }];
    })
    .slice(0, MAX_PLACES);

/** Straight-line miles from a home to a place, or null for a home with no point. */
export const milesTo = (home: LatLon | null, place: ClientPlace): number | null =>
  home ? milesBetween(home, place) : null;

/**
 * Homes nearest a place first. Stable, so two homes the same distance keep
 * Kevin's order; a home with no point on the map goes last rather than first.
 *
 * By road miles when `roadMiles` has them for EVERY home on the map, by the
 * straight line otherwise: a list half in one and half in the other would put
 * a home 6 miles by road below one 7 miles as the crow flies.
 */
export const sortByPlace = <T extends { point: LatLon | null }>(
  items: T[],
  place: ClientPlace,
  roadMiles?: (item: T) => number | null
): T[] => {
  const onMap = items.filter((item) => item.point !== null);
  const byRoad = roadMiles !== undefined && onMap.length > 0 && onMap.every((item) => roadMiles(item) !== null);
  return items
    .map((item, i) => ({
      item,
      i,
      miles: item.point === null ? null : byRoad ? roadMiles!(item) : milesTo(item.point, place),
    }))
    .sort((a, b) => {
      if (a.miles === null && b.miles === null) return a.i - b.i;
      if (a.miles === null) return 1;
      if (b.miles === null) return -1;
      return a.miles - b.miles || a.i - b.i;
    })
    .map((entry) => entry.item);
};

/**
 * Directions in Google Maps, by car and by transit: the real times, with traffic
 * and the T's schedule, which a straight line cannot give. Kevin chose this over
 * printing a drive time with no traffic in it (2026-12-09).
 *
 * The page opens these with a BUTTON, not a link, so GA4's outbound-click
 * measurement never records the client's address (see ListingPicks.tsx).
 */
export const commuteUrls = (from: string, place: ClientPlace): { drive: string; transit: string } => {
  const base = (mode: string) =>
    `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(
      place.address
    )}&travelmode=${mode}`;
  return { drive: base('driving'), transit: base('transit') };
};

/* -------------------------------------------------------------------------- */
/* What is near a home                                                         */
/* -------------------------------------------------------------------------- */

/** How close counts as "near" for each list. Walking distances, except the highway. */
export const NEAR = {
  /** Bus stops are asked for within this, and drawn. About an eight-minute walk. */
  busMiles: 0.4,
  /** Restaurants are counted within this ("14 within ½ mi"). */
  diningMiles: 0.5,
  /** The highway exits asked for. A ramp is driven to. */
  highwayMiles: 8,
} as const;

/** The nearest stations to a home, from every rail platform the MBTA has. */
export const nearestStations = (platforms: MbtaStop[], home: LatLon, count = 2): Place[] =>
  transitFrom(platforms, home).slice(0, count);

/** A station as one line: "Newton Centre · Green Line · 0.4 mi". */
export const stationLine = (station: Place, lang: Lang = 'en'): string =>
  [station.name, station.note, localMiles(station.distance, lang)].filter(Boolean).join(' · ');

/** The nearest exit of each highway, nearest first. */
export const nearestExits = (features: ArcFeature[], home: LatLon): Place[] => highwaysFrom(features, home);

/** "I-95 (Route 128) · Exit 20 · 1.8 mi" ("Lối ra 20 · 1.8 dặm" in Vietnamese). */
export const exitLine = (exit: Place, lang: Lang = 'en'): string =>
  [
    exit.name,
    lang === 'vi' ? exit.note.split(' · ')[0].replace(/^Exit\b/, 'Lối ra') : exit.note.split(' · ')[0],
    localMiles(exit.distance, lang),
  ]
    .filter(Boolean)
    .join(' · ');

/** How many of those are within walking distance of the home. */
export const diningWithin = (dining: Place[], home: LatLon, miles: number = NEAR.diningMiles): number =>
  dining.filter((d) => d.lat !== null && d.lon !== null && milesBetween(home, { lat: d.lat, lon: d.lon }) <= miles)
    .length;

/**
 * "38 restaurants & cafés within ½ mi", or the nearest one when none are that
 * close. `dining` is nearest first (storedDining). The count is exact: the
 * restaurants are our own stored copy (storedPlaces.ts), not a service's first
 * page of answers.
 */
export const diningLine = (dining: Place[], home: LatLon, lang: Lang = 'en'): string | null => {
  if (dining.length === 0) return null;
  const close = diningWithin(dining, home);
  if (close === 0) {
    return lang === 'vi'
      ? `Nhà hàng gần nhất: ${dining[0].name}, ${localMiles(dining[0].distance, lang)}`
      : `Nearest restaurant: ${dining[0].name}, ${dining[0].distance}`;
  }
  if (lang === 'vi') return `${close} nhà hàng và quán cà phê trong vòng ½ dặm`;
  return `${close} ${close === 1 ? 'restaurant or café' : 'restaurants & cafés'} within ½ mi`;
};

/** How many homes one question to Google may be about (MAX_POINTS on the server). */
export const GOOGLE_HOMES_MAX = 20;

/* -------------------------------------------------------------------------- */
/* Travel times, from Google                                                   */
/* -------------------------------------------------------------------------- */

export interface Trip {
  minutes: number;
  miles: number | null;
}

export interface TripPair {
  drive: Trip | null;
  transit: Trip | null;
  /**
   * False when transit was not asked because this month's free transit times
   * were spent: a blank then means "not looked up", never "no route".
   */
  transitAsked?: boolean;
}

/** "38 min", "1 hr 5 min" ("38 phút", "1 giờ 5 phút"). */
export const minutesText = (minutes: number, lang: Lang = 'en'): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (lang === 'vi') return h > 0 ? `${h} giờ${m > 0 ? ` ${m} phút` : ''}` : `${m} phút`;
  return h > 0 ? `${h} hr${m > 0 ? ` ${m} min` : ''}` : `${m} min`;
};

/**
 * A home's trip to one place, in one line: "38 min drive · 52 min by transit ·
 * 9.8 mi by road". Null when Google gave neither, and the page falls back to the
 * road miles or the straight line. The miles are OUR road miles where the page
 * has them (`roadMiles`), Google's only where it does not, so a card never
 * carries two road distances that disagree by a tenth.
 */
export const tripLine = (
  pair: TripPair | null | undefined,
  lang: Lang = 'en',
  roadMiles: number | null = null
): string | null => {
  if (!pair || (!pair.drive && !pair.transit)) return null;
  const parts: string[] = [];
  if (pair.drive) parts.push(`${minutesText(pair.drive.minutes, lang)} ${lang === 'vi' ? 'lái xe' : 'drive'}`);
  if (pair.transit) {
    parts.push(`${minutesText(pair.transit.minutes, lang)} ${lang === 'vi' ? 'đi tàu/xe buýt' : 'by transit'}`);
  } else if (pair.drive && pair.transitAsked !== false) {
    parts.push(lang === 'vi' ? 'không có tuyến tàu/xe buýt' : 'no transit route');
  }
  const miles = roadMiles ?? pair.drive?.miles ?? null;
  if (miles !== null) {
    parts.push(lang === 'vi' ? `quãng đường ${milesText(miles, lang)}` : `${milesText(miles)} by road`);
  }
  return parts.join(' · ');
};

/**
 * Which places a set of travel times is for, written as the server writes it:
 * the server keeps coordinates to five places, so a place the page has not saved
 * yet (still being typed in) never matches, and times for Work are never shown
 * under School after the client reorders or removes one.
 */
const round5 = (n: number): number => Math.round(n * 1e5) / 1e5;
export const placeSignature = (places: Pick<ClientPlace, 'lat' | 'lon'>[]): string[] =>
  places.map((p) => `${round5(p.lat)},${round5(p.lon)}`);

/** The server's answer to `commute`, read defensively, or null when it is not for these places. */
export const tripsFor = (
  answer: { places?: unknown; trips?: unknown; asked?: unknown },
  places: Pick<ClientPlace, 'lat' | 'lon'>[]
): Record<string, (TripPair | null)[]> | null => {
  const want = placeSignature(places);
  const got = Array.isArray(answer.places) ? answer.places : null;
  if (!got || got.length !== want.length || got.some((p, i) => p !== want[i])) return null;
  if (!answer.trips || typeof answer.trips !== 'object') return null;
  const trip = (raw: unknown): Trip | null => {
    if (!raw || typeof raw !== 'object') return null;
    const { minutes, miles } = raw as Record<string, unknown>;
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return null;
    return { minutes, miles: typeof miles === 'number' && Number.isFinite(miles) ? miles : null };
  };
  // Which modes the server asked Google for: one whose free allowance was spent
  // is left out, and its blanks must not read as "no route".
  const asked = answer.asked && typeof answer.asked === 'object' ? (answer.asked as Record<string, unknown>) : {};
  const transitAsked = asked.transit !== false;
  const out: Record<string, (TripPair | null)[]> = {};
  for (const [mls, list] of Object.entries(answer.trips as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    out[mls] = want.map((_, j) => {
      const entry = list[j];
      if (!entry || typeof entry !== 'object') return null;
      const { drive, transit } = entry as Record<string, unknown>;
      const pair: TripPair = { drive: trip(drive), transit: trip(transit) };
      if (!transitAsked) pair.transitAsked = false;
      return pair.drive || pair.transit ? pair : null;
    });
  }
  return out;
};

/**
 * Homes quickest to a place first: by the drive at rush hour where Google gave
 * one, by the straight line otherwise. Stable, and a home with neither goes last.
 */
export const sortByTrip = <T extends { mls: string; point: LatLon | null }>(
  items: T[],
  place: ClientPlace,
  driveMinutes: (mls: string) => number | null,
  roadMiles?: (mls: string) => number | null
): T[] => {
  const anyTimes = items.some((item) => driveMinutes(item.mls) !== null);
  if (!anyTimes) return sortByPlace(items, place, roadMiles && ((item) => roadMiles(item.mls)));
  return items
    .map((item, i) => ({ item, i, by: driveMinutes(item.mls) }))
    .sort((a, b) => {
      if (a.by === null && b.by === null) return a.i - b.i;
      if (a.by === null) return 1;
      if (b.by === null) return -1;
      return a.by - b.by || a.i - b.i;
    })
    .map((entry) => entry.item);
};

/* -------------------------------------------------------------------------- */
/* Road miles and routes, worked out by this site                             */
/* -------------------------------------------------------------------------- */

/**
 * One home's route to one place, from listing-page's `routes`: the miles by
 * road and the route itself as an encoded polyline. Worked out on the roads the
 * site stores (OpenStreetMap's, through Overture), with no traffic, which is why
 * the page shows the miles and never a time. See supabase/functions/_shared/roads.ts.
 */
export interface RoadRoute {
  miles: number;
  path: string;
}

/**
 * The server's answer to `routes`, read defensively, or null when it is for
 * other places than the page now has. By MLS number, in the order of `places`;
 * a pair with no route is null and the page keeps the straight line for it.
 */
export const routesFor = (
  answer: { places?: unknown; routes?: unknown },
  places: Pick<ClientPlace, 'lat' | 'lon'>[]
): Record<string, (RoadRoute | null)[]> | null => {
  const want = placeSignature(places);
  const got = Array.isArray(answer.places) ? answer.places : null;
  if (!got || got.length !== want.length || got.some((p, i) => p !== want[i])) return null;
  if (!answer.routes || typeof answer.routes !== 'object') return null;
  const out: Record<string, (RoadRoute | null)[]> = {};
  for (const [mls, list] of Object.entries(answer.routes as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    out[mls] = want.map((_, j) => {
      const entry = list[j];
      if (!entry || typeof entry !== 'object') return null;
      const { miles, path } = entry as Record<string, unknown>;
      if (typeof miles !== 'number' || !Number.isFinite(miles) || miles < 0) return null;
      if (typeof path !== 'string' || path.length === 0) return null;
      return { miles, path };
    });
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* Buses                                                                       */
/* -------------------------------------------------------------------------- */

/** A bus stop row from the MBTA's /stops, asked for with fields[stop]=name,latitude,longitude. */
export interface MbtaBusStop {
  id: string;
  attributes: { name?: string | null; latitude?: number | null; longitude?: number | null };
}

/** A route row from /routes. A bus's number is its short_name ("52", "SL4", "CT2"). */
export interface MbtaRoute {
  id: string;
  attributes: {
    short_name?: string | null;
    long_name?: string | null;
    color?: string | null;
    type?: number | null;
  };
}

export interface BusStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  miles: number;
}

export interface BusNearby {
  /** Nearest first. Drawn on the map. */
  stops: BusStop[];
  /** Every route that stops at any of them, in number order: "52", "59", "504", "SL4". */
  routes: string[];
}

/** Route numbers as a person reads them: 9 before 52 before 504, then the lettered ones. */
const byRouteNumber = (a: string, b: string): number =>
  a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

export const busNearby = (stops: MbtaBusStop[], routes: MbtaRoute[], home: LatLon): BusNearby => {
  const seen = new Set<string>();
  const near: BusStop[] = [];
  for (const stop of stops) {
    const { name, latitude, longitude } = stop.attributes;
    if (typeof latitude !== 'number' || typeof longitude !== 'number' || seen.has(stop.id)) continue;
    seen.add(stop.id);
    const miles = milesBetween(home, { lat: latitude, lon: longitude });
    if (miles > NEAR.busMiles) continue;
    near.push({ id: stop.id, name: (name ?? '').trim() || 'Bus stop', lat: latitude, lon: longitude, miles });
  }
  near.sort((a, b) => a.miles - b.miles);

  const numbers = [
    ...new Set(
      routes
        .filter((r) => r.attributes.type === 3 || r.attributes.type === undefined || r.attributes.type === null)
        .map((r) => (r.attributes.short_name ?? '').trim() || (r.attributes.long_name ?? '').trim())
        .filter(Boolean)
    ),
  ].sort(byRouteNumber);

  return { stops: near, routes: near.length > 0 ? numbers : [] };
};

/** "Bus 52, 59 · stop 0.1 mi", or null with no stop close enough. */
export const busLine = (bus: BusNearby | null, lang: Lang = 'en'): string | null => {
  if (!bus || bus.stops.length === 0) return null;
  const nearest = milesText(bus.stops[0].miles, lang);
  if (bus.routes.length === 0) return lang === 'vi' ? `Trạm xe buýt cách ${nearest}` : `Bus stop ${nearest}`;
  const shown = bus.routes.slice(0, 6);
  const more = bus.routes.length - shown.length;
  const routes = `${shown.join(', ')}${more > 0 ? ` +${more}` : ''}`;
  return lang === 'vi' ? `Xe buýt ${routes} · trạm cách ${nearest}` : `Bus ${routes} · stop ${nearest}`;
};

/* -------------------------------------------------------------------------- */
/* The T's lines, for the map                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Google's encoded polyline (precision 5), which is how the MBTA sends a line's
 * shape. Malformed input stops at the last whole point rather than throwing.
 */
export const decodePolyline = (encoded: string): LatLon[] => {
  const points: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return null;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) break;
    lat += dLat;
    lon += dLon;
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points;
};

export type LineKind = 'subway' | 'light' | 'commuter';

export interface TransitLine {
  id: string;
  name: string;
  /** "#DA291C" — the MBTA's own colour for it. */
  color: string;
  kind: LineKind;
  /** One or more paths: the Red Line has two branches. */
  paths: LatLon[][];
}

/**
 * A /route_patterns reply with `include=representative_trip.shape,route`: the
 * patterns, and beside them the trips, their shapes and the routes (name, colour,
 * type) — one request for every line on the map.
 */
export interface MbtaPatterns {
  data?: {
    id: string;
    attributes?: { direction_id?: number | null };
    relationships?: {
      route?: { data?: { id?: string } | null };
      representative_trip?: { data?: { id?: string } | null };
    };
  }[];
  included?: {
    type: string;
    id: string;
    attributes?: {
      polyline?: string | null;
      color?: string | null;
      long_name?: string | null;
      short_name?: string | null;
      type?: number | null;
    };
    relationships?: { shape?: { data?: { id?: string } | null } };
  }[];
}

const KIND: Record<number, LineKind> = { 0: 'light', 1: 'subway', 2: 'commuter' };

/**
 * Every rail line with its paths. One direction of each pattern is enough — the
 * other is the same track — and a service that runs only for events at Gillette
 * is not a way to get to work.
 */
export const transitLines = (patterns: MbtaPatterns): TransitLine[] => {
  const included = patterns.included ?? [];
  const shapes = new Map(
    included.filter((i) => i.type === 'shape').map((i) => [i.id, i.attributes?.polyline ?? ''])
  );
  const tripShape = new Map(
    included
      .filter((i) => i.type === 'trip')
      .map((i) => [i.id, i.relationships?.shape?.data?.id ?? ''])
  );

  const lines = new Map<string, TransitLine>();
  for (const route of included.filter((i) => i.type === 'route')) {
    const type = route.attributes?.type;
    const name = (route.attributes?.long_name ?? '').trim();
    if (typeof type !== 'number' || !(type in KIND) || !name || /event/i.test(name)) continue;
    lines.set(route.id, {
      id: route.id,
      name,
      color: `#${(route.attributes?.color ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 6) || '666666'}`,
      kind: KIND[type],
      paths: [],
    });
  }

  for (const pattern of patterns.data ?? []) {
    if ((pattern.attributes?.direction_id ?? 0) !== 0) continue;
    const line = lines.get(pattern.relationships?.route?.data?.id ?? '');
    const trip = pattern.relationships?.representative_trip?.data?.id ?? '';
    const polyline = shapes.get(tripShape.get(trip) ?? '');
    if (!line || !polyline) continue;
    const path = decodePolyline(polyline);
    if (path.length > 1) line.paths.push(path);
  }

  // Drawn commuter rail first, so the subway sits on top where they share track.
  const order: Record<LineKind, number> = { commuter: 0, light: 1, subway: 2 };
  return [...lines.values()].filter((l) => l.paths.length > 0).sort((a, b) => order[a.kind] - order[b.kind]);
};

/** The stations to draw: one dot per station name, from every platform. */
export const stationDots = (platforms: MbtaStop[]): { name: string; lines: string; lat: number; lon: number }[] => {
  const byName = new Map<string, { name: string; lines: Set<string>; lat: number; lon: number }>();
  for (const p of platforms) {
    const a = p.attributes;
    const name = (a.name ?? '').trim();
    if (!name || typeof a.latitude !== 'number' || typeof a.longitude !== 'number') continue;
    const line = (a.description ?? '').split(' - ')[1]?.trim() ?? '';
    const known = byName.get(name.toLowerCase());
    if (known) {
      if (line) known.lines.add(line);
    } else {
      byName.set(name.toLowerCase(), {
        name,
        lines: new Set(line ? [line] : []),
        lat: a.latitude,
        lon: a.longitude,
      });
    }
  }
  return [...byName.values()].map((s) => ({ name: s.name, lines: [...s.lines].join(', '), lat: s.lat, lon: s.lon }));
};

/* -------------------------------------------------------------------------- */
/* Homes on the page                                                           */
/* -------------------------------------------------------------------------- */

/** One line for a home that is no longer listed: "12 Elm St, Newton". */
export const goneLine = (home: { address: string; town: string; mlsNumber: string }): string =>
  [home.address, home.town].filter(Boolean).join(', ') || `MLS ${home.mlsNumber}`;

/** "No longer listed: 12 Elm St, Newton and 9 Oak Ave, Needham" */
export const goneNotice = (lines: string[], lang: Lang = 'en'): string | null =>
  lines.length === 0
    ? null
    : lang === 'vi'
      ? `Không còn rao: ${joinNames(lines, lang)}.`
      : `No longer listed: ${joinNames(lines)}.`;

/** The address Google Maps is given for a home: street, town, state and ZIP. */
export const homeAddress = (home: { address: string | null; town: string | null; state: string | null; zip: string | null }): string =>
  [home.address, home.town, [home.state, home.zip].filter(Boolean).join(' ')]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
