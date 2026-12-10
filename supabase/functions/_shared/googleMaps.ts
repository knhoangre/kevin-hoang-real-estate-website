/**
 * Google, for a client's /picks page: how long the trip from each home to the
 * places the client typed takes at rush hour, by car and by the T. (It also
 * counted the restaurants around each home until 2026-12-10; those are now
 * stored on the site from Overture's open data, which may be kept, where
 * Google's may not. See src/lib/storedPlaces.ts.)
 *
 * Kevin chose Google on 2026-12-09, capped at its free allowance. The rules that
 * shape this module come from Google's terms and price list, not from taste:
 *
 *   GOOGLE'S RESULTS MAY ONLY BE SHOWN WITH A GOOGLE MAP. That is why the page's
 *   map is Google's whenever these are, and why the page asks for none of this
 *   when it has fallen back to its OpenStreetMap map.
 *
 *   NOTHING HERE IS STORED. A travel time is not on the list of things Google
 *   allows to be kept at all, so these are asked when the page is opened, and
 *   live as long as the visit.
 *
 *   TRAVEL TIMES ARE ONE MATRIX PER MODE: every home to every place. Driving
 *   with traffic is the Pro SKU (5,000 elements free a month), transit
 *   Essentials (10,000). A message of ten homes and one place is ten of each.
 *   The daily quotas Kevin sets in the Cloud console are what make that a hard
 *   cap: past them Google refuses, and the page shows straight-line miles.
 *
 * The pure half (the departure time, reading a matrix) is exported for
 * `node scripts/picks-check.ts`; the fetch is thin.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

/* -------------------------------------------------------------------------- */
/* When "rush hour" is                                                         */
/* -------------------------------------------------------------------------- */

const ZONE = 'America/New_York';

/** Minutes east of UTC for Boston at an instant: -300 in winter, -240 in summer. */
const bostonOffset = (at: Date): number => {
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone: ZONE, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT-5';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!m) return -300;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
};

/** The calendar date in Boston at an instant, and its weekday (0 is Sunday). */
const bostonDate = (at: Date): { y: number; m: number; d: number; dow: number; minutes: number } => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value])
  );
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    dow,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
};

/** The hour a commute is priced at: leaving home at 8 in the morning. */
export const RUSH_HOUR = 8;

/**
 * The next weekday at 8:00 AM in Boston, as an instant. Today's if it is a
 * weekday before 7:30 (Google wants a departure in the future, with room for the
 * request to arrive), otherwise the next weekday's. Daylight saving is read for
 * that date, not today's, so a Friday evening before the clocks change still
 * asks for 8 AM on the Monday after.
 */
export const nextRushHour = (now: Date): Date => {
  for (let ahead = 0; ahead < 8; ahead += 1) {
    const day = bostonDate(new Date(now.getTime() + ahead * 86_400_000));
    if (day.dow === 0 || day.dow === 6) continue;
    if (ahead === 0 && day.minutes >= RUSH_HOUR * 60 - 30) continue;
    // Noon UTC on that date is the same Boston date, and on the right side of
    // any 2 AM clock change, so its offset is the one 8 AM has.
    const noon = new Date(Date.UTC(day.y, day.m - 1, day.d, 12));
    return new Date(Date.UTC(day.y, day.m - 1, day.d, RUSH_HOUR) - bostonOffset(noon) * 60_000);
  }
  // Unreachable: some day in any eight is a weekday.
  return new Date(now.getTime() + 86_400_000);
};

/* -------------------------------------------------------------------------- */
/* What is counted                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The things of Google's the page uses, as the database's counter names them
 * (google_take() in 20261211100000_google_usage, which holds the limits: 90% of
 * each free amount a month, a quarter of that a day). Every request made with
 * the server key is asked for there first, in exactly the units Google bills,
 * and is not made if the answer is no. The counter also knows 'places_text',
 * the restaurant count's, which nothing asks for any more.
 */
export type GoogleSku = 'maps' | 'matrix_pro' | 'matrix_essentials';

/**
 * A drive time with traffic is Compute Route Matrix PRO (the TRAFFIC_AWARE
 * routing preference is what makes it Pro); transit names no preference, so it
 * is Essentials.
 */
export const matrixSku = (mode: Mode): GoogleSku => (mode === 'drive' ? 'matrix_pro' : 'matrix_essentials');

/** A matrix is billed per element: every home times every place. */
export const matrixUnits = (homes: number, places: number): number => homes * places;

/* -------------------------------------------------------------------------- */
/* Travel times                                                                */
/* -------------------------------------------------------------------------- */

export type Mode = 'drive' | 'transit';

/** One home to one place: minutes, and miles by road where Google gives them. */
export interface Trip {
  minutes: number;
  miles: number | null;
}

/** An element of computeRouteMatrix's answer, as the field mask asks for it. */
export interface MatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  duration?: string;
  distanceMeters?: number;
  condition?: string;
  status?: { code?: number; message?: string };
}

/**
 * The answer laid out as [home][place]. An element that failed, or found no
 * route (a transit trip with no service), is null rather than a zero: "0 min by
 * T" would be the worst thing this page could say.
 */
export const tripsFrom = (elements: MatrixElement[], homes: number, places: number): (Trip | null)[][] => {
  const grid: (Trip | null)[][] = Array.from({ length: homes }, () => Array<Trip | null>(places).fill(null));
  for (const e of elements) {
    // An omitted index is 0: proto3 leaves zero values out of the JSON.
    const o = e.originIndex ?? 0;
    const d = e.destinationIndex ?? 0;
    if (o < 0 || o >= homes || d < 0 || d >= places) continue;
    if (e.status?.code) continue;
    if (e.condition && e.condition !== 'ROUTE_EXISTS') continue;
    const seconds = Number.parseFloat((e.duration ?? '').replace(/s$/, ''));
    if (!Number.isFinite(seconds) || seconds <= 0) continue;
    grid[o][d] = {
      minutes: Math.max(1, Math.round(seconds / 60)),
      miles: typeof e.distanceMeters === 'number' ? Math.round((e.distanceMeters / 1609.344) * 10) / 10 : null,
    };
  }
  return grid;
};

const waypoint = (p: LatLon) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lon } } } });

/** The request body for one mode. Exported so the check can see what is asked. */
export const matrixBody = (homes: LatLon[], places: LatLon[], mode: Mode, departAt: Date) => ({
  origins: homes.map(waypoint),
  destinations: places.map(waypoint),
  travelMode: mode === 'drive' ? 'DRIVE' : 'TRANSIT',
  // Traffic at 8 AM is the point of asking Google at all. Transit takes no
  // routing preference: the timetable is its traffic.
  ...(mode === 'drive' ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
  departureTime: departAt.toISOString(),
});

const MATRIX = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';

export const routeMatrix = async (
  apiKey: string,
  homes: LatLon[],
  places: LatLon[],
  mode: Mode,
  departAt: Date
): Promise<(Trip | null)[][]> => {
  const response = await fetch(MATRIX, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,condition,status',
    },
    body: JSON.stringify(matrixBody(homes, places, mode, departAt)),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Routes answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const data = (await response.json()) as MatrixElement[] | MatrixElement;
  return tripsFrom(Array.isArray(data) ? data : [data], homes.length, places.length);
};
