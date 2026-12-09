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
  placesFromPhoton,
  transitFrom,
  type ArcFeature,
  type LatLon,
  type MbtaStop,
  type PhotonFeature,
  type Place,
} from './around.ts';

export type { LatLon, Place };

/* -------------------------------------------------------------------------- */
/* Who it is for                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The link Kevin copies, the same one the text and the email carry: a mirror of
 * `pageUrl` in the listing-page function's module, and picks-check compares the
 * two. The www host because every other link this site mails out uses it.
 */
export const picksUrl = (key: string): string => `https://www.kevinhoang.co/picks?k=${key}`;

/** "Tammy", "Tammy and Matthew", "Tammy, Matthew and Linh". */
export const joinNames = (names: string[]): string =>
  names.length <= 1
    ? names[0] ?? ''
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The page's h1. First names only: that is all the page is ever sent. */
export const pageHeading = (names: string[]): string =>
  names.length > 0 ? `Homes for ${joinNames(names)}` : 'Homes for you';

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
 */
export const sortByPlace = <T extends { point: LatLon | null }>(items: T[], place: ClientPlace): T[] =>
  items
    .map((item, i) => ({ item, i, miles: milesTo(item.point, place) }))
    .sort((a, b) => {
      if (a.miles === null && b.miles === null) return a.i - b.i;
      if (a.miles === null) return 1;
      if (b.miles === null) return -1;
      return a.miles - b.miles || a.i - b.i;
    })
    .map((entry) => entry.item);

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
export const stationLine = (station: Place): string =>
  [station.name, station.note, station.distance].filter(Boolean).join(' · ');

/** The nearest exit of each highway, nearest first. */
export const nearestExits = (features: ArcFeature[], home: LatLon): Place[] => highwaysFrom(features, home);

/** "I-95 (Route 128) · Exit 20 · 1.8 mi" */
export const exitLine = (exit: Place): string =>
  [exit.name, exit.note.split(' · ')[0], exit.distance].filter(Boolean).join(' · ');

/** Restaurants and cafés, nearest first, a chain counted once. */
export const nearbyDining = (features: PhotonFeature[], home: LatLon): Place[] =>
  placesFromPhoton(features, 'dining', home);

/** How many of those are within walking distance of the home. */
export const diningWithin = (dining: Place[], home: LatLon, miles: number = NEAR.diningMiles): number =>
  dining.filter((d) => d.lat !== null && d.lon !== null && milesBetween(home, { lat: d.lat, lon: d.lon }) <= miles)
    .length;

/** "12 restaurants & cafés within ½ mi", or the nearest one when none are that close. */
export const diningLine = (dining: Place[], home: LatLon): string | null => {
  if (dining.length === 0) return null;
  const close = diningWithin(dining, home);
  if (close === 0) return `Nearest restaurant: ${dining[0].name}, ${dining[0].distance}`;
  // placesFromPhoton keeps twelve, so twelve close means "at least".
  const count = close >= 12 ? '12+' : String(close);
  return `${count} ${close === 1 ? 'restaurant or café' : 'restaurants & cafés'} within ½ mi`;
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
export const busLine = (bus: BusNearby | null): string | null => {
  if (!bus || bus.stops.length === 0) return null;
  const nearest = formatMiles(bus.stops[0].miles);
  if (bus.routes.length === 0) return `Bus stop ${nearest}`;
  const shown = bus.routes.slice(0, 6);
  const more = bus.routes.length - shown.length;
  return `Bus ${shown.join(', ')}${more > 0 ? ` +${more}` : ''} · stop ${nearest}`;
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
export const goneNotice = (lines: string[]): string | null =>
  lines.length === 0 ? null : `No longer listed: ${joinNames(lines)}.`;

/** The address Google Maps is given for a home: street, town, state and ZIP. */
export const homeAddress = (home: { address: string | null; town: string | null; state: string | null; zip: string | null }): string =>
  [home.address, home.town, [home.state, home.zip].filter(Boolean).join(' ')]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
