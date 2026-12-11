/**
 * Assertions for the client's own page for a Send listings message, /picks:
 * what it says about each home, and what the server lets leave and come back.
 *
 *   node scripts/picks-check.ts
 *
 * Node runs the TypeScript directly (type stripping, Node 23+), so this imports
 * the modules the page and the edge function run rather than copies of them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import {
  busLine,
  busNearby,
  commuteUrls,
  decodePolyline,
  diningLine,
  exitLine,
  goneNotice,
  homeAddress,
  inPlaceBounds,
  MAX_PLACES as CLIENT_MAX_PLACES,
  milesTo,
  nearestStations,
  pageHeading,
  picksUrl,
  PLACE_BOUNDS as CLIENT_BOUNDS,
  placeName,
  placesFrom,
  sortByPlace,
  stationDots,
  stationLine,
  transitLines,
  GOOGLE_HOMES_MAX,
  milesText,
  minutesText,
  placeSignature,
  routesFor,
  sortByTrip,
  tripLine,
  tripsFor,
  type ClientPlace,
  type MbtaBusStop,
  type MbtaRoute,
  type Place,
} from '../src/lib/picks.ts';
import type { MbtaStop } from '../src/lib/around.ts';
import {
  MAX_PLACES as SERVER_MAX_PLACES,
  PLACE_BOUNDS as SERVER_BOUNDS,
  SHARE_KEY,
  cleanPlaces,
  firstNames,
  homesOf,
  isShareKey,
  pageOf,
  pageUrl,
  placesOf,
  MAX_POINTS,
  cleanHomePoints,
} from '../supabase/functions/_shared/listingPage.ts';
import {
  matrixBody,
  matrixSku,
  matrixUnits,
  nextRushHour,
  tripsFrom,
} from '../supabase/functions/_shared/googleMaps.ts';
import { CARD_STATUSES_VI } from '../src/lib/cardWordsVi.ts';
import {
  DINING_LOOK_MILES,
  TILE,
  diningOnMap,
  parseTile,
  storedDining,
  tileKey,
  tilesAround,
  type StoredPlace,
} from '../src/lib/storedPlaces.ts';
import { NEAR } from '../src/lib/picks.ts';
import { allowanceLines, resetLine, stoppedText } from '../src/lib/googleAllowance.ts';
import { statusLabel } from '../supabase/functions/_shared/listingEmail.ts';
import {
  F_MAJOR,
  F_NOSNAP,
  F_ONEWAY,
  F_RESTRICTED,
  ROAD_BOX,
  TILE as ROAD_TILE,
  buildGraph,
  encodePolyline,
  metersBetween,
  parseSquare,
  routeAll,
  simplifyPath,
  snap,
  squareKey,
  squaresForTrip,
  type LatLon as RoadPoint,
  type Square,
} from '../supabase/functions/_shared/roads.ts';

let failures = 0;
const is = (actual: unknown, expected: unknown, label: string) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`ok   ${label}`);
  } else {
    console.error(`FAIL ${label} (got ${a}, expected ${e})`);
    failures += 1;
  }
};

/** A point so many miles north and east of a home, near enough for these distances. */
const HOME = { lat: 42.329444, lon: -71.1925 }; // Newton Centre
const off = (north: number, east: number) => ({
  lat: HOME.lat + north / 69.05,
  lon: HOME.lon + east / (69.17 * Math.cos((HOME.lat * Math.PI) / 180)),
});

/* ---- The server and the page agree ---------------------------------------- */

is(CLIENT_BOUNDS, SERVER_BOUNDS, 'the page and the server draw Massachusetts the same');
is(CLIENT_MAX_PLACES, SERVER_MAX_PLACES, 'and allow the same number of places');
const migration = readFileSync(
  new URL('../supabase/migrations/20261209100000_listing_send_page.sql', import.meta.url),
  'utf8'
);
is(migration.includes(`'${SHARE_KEY.source}'`), true, 'the key the server accepts is the shape the database enforces');
is(
  migration.includes('jsonb_array_length(places) <= 3') && SERVER_MAX_PLACES === 3,
  true,
  'and the database keeps as many places as the server allows'
);

/* ---- Keys and what leaves ------------------------------------------------- */

is(isShareKey('Ab12Cd34Ef56Gh78'), true, 'a 16-character URL-safe key is a key');
is(isShareKey('Ab12-d34_f56Gh78'), true, 'with - and _ in it');
is(
  [isShareKey('Ab12Cd34Ef56Gh7'), isShareKey('Ab12Cd34Ef56Gh789'), isShareKey('Ab12Cd34Ef56Gh7='), isShareKey(42)],
  [false, false, false, false],
  'one short, one long, base64 padding, and a number are not'
);
is(pageUrl('Ab12Cd34Ef56Gh78'), 'https://www.kevinhoang.co/picks?k=Ab12Cd34Ef56Gh78', "the page's address");
is(picksUrl('Ab12Cd34Ef56Gh78'), pageUrl('Ab12Cd34Ef56Gh78'), 'the link Kevin copies is the link the text sends');

is(
  firstNames([
    { name: 'Tammy Nguyen', email: 'tammy@example.com', phone: '617-555-0100', contactId: 4 },
    { name: '  Matthew   Nguyen ' },
    { name: 'Tammy Lee' },
    { name: '' },
    { email: 'nobody@example.com' },
  ]),
  ['Tammy', 'Matthew'],
  'first names only, once each, in order, and nobody without a name'
);

const row = {
  clients: [{ id: 'p1', name: 'Tammy Nguyen', email: 'tammy@example.com', phone: '617-555-0100', contactId: 4 }],
  homes: [
    { mlsNumber: '73568135', address: '170 Gore St Unit 417', town: 'Cambridge', state: 'MA', zip: '02141', listPrice: 799000, status: 'ACT', propType: 'CC' },
    { mlsNumber: 'not-a-number', address: 'x' },
  ],
  note: '  These just came on.  ',
  places: [{ label: 'Work', address: '1 Main St, Boston', lat: 42.36, lon: -71.06, secret: 'x' }],
  created_at: '2026-12-09T15:00:00Z',
};
const page = pageOf(row);
const leaving = JSON.stringify(page);
is(
  ['tammy@example.com', '617-555-0100', 'contactId', '"p1"', 'listPrice', 'secret'].filter((part) => leaving.includes(part)),
  [],
  'what leaves holds no email, phone, CRM id, row id, or anything not whitelisted'
);
is(page.names, ['Tammy'], 'it holds their first name');
is(page.note, 'These just came on.', "and Kevin's note, trimmed");
is(page.homes, [{ mlsNumber: '73568135', address: '170 Gore St Unit 417', town: 'Cambridge', state: 'MA', zip: '02141' }], 'and each real home');
is(pageOf({ ...row, note: '   ' }).note, null, 'a blank note is no note');
is(homesOf('nonsense'), [], 'homes that are not a list are none');

/* ---- The places a client types --------------------------------------------- */

const WORK = { label: 'Work', address: '55 Fruit St, Boston, MA 02114', lat: 42.3626, lon: -71.0691 };
is(cleanPlaces([WORK]), [WORK], 'a place in Boston is kept as sent');
is(
  cleanPlaces([{ ...WORK, label: '  ' + 'x'.repeat(60), lat: 42.123456789, lon: -71.987654321 }])?.[0],
  { label: 'x'.repeat(40), address: WORK.address, lat: 42.12346, lon: -71.98765 },
  'a long label is cut to forty, and the point rounded to about a metre'
);
is(cleanPlaces([WORK, WORK, WORK, WORK]), null, 'four places are refused, not cut to three');
is(cleanPlaces([{ ...WORK, lat: 40.7128, lon: -74.006 }]), null, 'New York is refused');
is(cleanPlaces([{ ...WORK, lat: '42.36' }]), null, 'a number as text is refused');
is(cleanPlaces([{ ...WORK, address: ' ' }]), null, 'a place with no address is refused');
is(cleanPlaces([{ ...WORK, lat: Number.NaN }]), null, 'not a number is refused');
is(cleanPlaces('Work'), null, 'places that are not a list are refused');
is(cleanPlaces([]), [], 'and none at all is fine: that is how the last one is removed');
is(placesOf([WORK, { label: 'x' }, { ...WORK, lat: 0 }]), [WORK], 'a stored list keeps only what would pass today');

is(placesFrom([WORK, { ...WORK, lat: 51.5 }, { ...WORK, address: '' }]), [WORK], 'the page reads them back the same way');
is(placeName(WORK), 'Work', 'a place is called what the client called it');
is(placeName({ ...WORK, label: '' }), '55 Fruit St', 'or its street');
is(inPlaceBounds({ lat: 42.36, lon: -71.06 }), true, 'Boston is in Massachusetts');
is(inPlaceBounds({ lat: 41.76, lon: -72.67 }), true, "Hartford is inside the box: it is a box, and the locator is the state's");

/* ---- Distances and the order of the homes ---------------------------------- */

const place: ClientPlace = { label: 'Work', address: 'x', ...off(3, 0) };
const homes = [
  { name: 'far', point: off(0, 0) },
  { name: 'unplaced', point: null },
  { name: 'near', point: off(2, 0) },
  { name: 'also-far', point: off(6, 0) },
];
is(sortByPlace(homes, place).map((h) => h.name), ['near', 'far', 'also-far', 'unplaced'], 'nearest the place first, and a home with no point last');
is(
  sortByPlace([{ name: 'a', point: off(1, 0) }, { name: 'b', point: off(1, 0) }], place).map((h) => h.name),
  ['a', 'b'],
  "two homes the same distance keep Kevin's order"
);
is(milesTo(null, place), null, 'a home with no point has no distance');
is(Math.round(milesTo(off(0, 0), place)! * 10) / 10, 3, 'three miles is three miles');

const urls = commuteUrls('170 Gore St Unit 417, Cambridge, MA 02141', {
  label: '',
  address: '1 Main St & Elm, Boston, MA',
  lat: 42.36,
  lon: -71.06,
});
is(
  urls.drive,
  'https://www.google.com/maps/dir/?api=1&origin=170%20Gore%20St%20Unit%20417%2C%20Cambridge%2C%20MA%2002141&destination=1%20Main%20St%20%26%20Elm%2C%20Boston%2C%20MA&travelmode=driving',
  'Google Maps gets both addresses, encoded, by car'
);
is(urls.transit.endsWith('&travelmode=transit'), true, 'and by transit');
is(
  homeAddress({ address: '170 Gore St Unit 417', town: 'Cambridge', state: 'MA', zip: '02141' }),
  '170 Gore St Unit 417, Cambridge, MA 02141',
  "a home's address for directions"
);
is(homeAddress({ address: '9 Oak Ave', town: 'Newton', state: null, zip: null }), '9 Oak Ave, Newton', 'with what is known');

/* ---- Stations ------------------------------------------------------------- */

const platform = (name: string, description: string, at: { lat: number; lon: number }, vehicle = 0): MbtaStop => ({
  attributes: { name, description, latitude: at.lat, longitude: at.lon, vehicle_type: vehicle },
});
const platforms = [
  platform('Newton Centre', 'Newton Centre - Green Line - (D) Riverside', off(0.3, 0)),
  platform('Newton Centre', 'Newton Centre - Green Line - Park Street & North', off(0.31, 0)),
  platform('Porter', 'Porter - Red Line - Alewife', off(4, 0), 1),
  platform('Porter', 'Porter - Commuter Rail - Track 1', off(4.01, 0), 2),
  platform('Newton Highlands', 'Newton Highlands - Green Line - (D) Riverside', off(-0.9, 0)),
];
const near = nearestStations(platforms, HOME);
is(near.map(stationLine), ['Newton Centre · Green Line · 0.3 mi', 'Newton Highlands · Green Line · 0.9 mi'], 'the two nearest stations, a platform each way counted once');
is(
  stationDots(platforms).find((s) => s.name === 'Porter')?.lines,
  'Red Line, Commuter Rail',
  'a station on two lines says both on the map'
);
is(stationDots(platforms).length, 3, 'one dot per station');

/* ---- Buses ---------------------------------------------------------------- */

const stop = (id: string, at: { lat: number; lon: number }, name = `Stop ${id}`): MbtaBusStop => ({
  id,
  attributes: { name, latitude: at.lat, longitude: at.lon },
});
const route = (short: string, type = 3): MbtaRoute => ({ id: short, attributes: { short_name: short, type } });
const bus = busNearby(
  [stop('1', off(0.25, 0)), stop('2', off(0.1, 0)), stop('3', off(0.9, 0)), stop('2', off(0.1, 0))],
  [route('59'), route('SL4'), route('504'), route('9'), route('52'), route('Red', 1)],
  HOME
);
is(bus.stops.map((s) => s.id), ['2', '1'], 'stops within about 0.4 mi, nearest first, each once');
is(bus.routes, ['9', '52', '59', '504', 'SL4'], 'routes in the order a person reads numbers, and no subway line');
is(busLine(bus), 'Bus 9, 52, 59, 504, SL4 · stop 0.1 mi', 'one line for the card');
is(busNearby([stop('3', off(0.9, 0))], [route('52')], HOME).routes, [], 'no stop close enough means no routes, whatever the MBTA said');
is(busLine(busNearby([], [], HOME)), null, 'and no line at all');
is(
  busLine(busNearby([stop('1', off(0.05, 0))], ['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => route(n)), HOME)),
  'Bus 1, 2, 3, 4, 5, 6 +2 · stop under 0.1 mi',
  'a long list of routes is cut, and says how many more'
);

/* ---- Restaurants and highways ---------------------------------------------- */

const dining = (name: string, at: { lat: number; lon: number }): Place => ({
  id: name,
  group: 'dining',
  name,
  note: 'Restaurant',
  distance: '',
  lat: at.lat,
  lon: at.lon,
  show: true,
});
is(
  diningLine([dining('A', off(0.1, 0)), dining('B', off(0.4, 0)), dining('C', off(0.7, 0))], HOME),
  '2 restaurants & cafés within ½ mi',
  'restaurants within half a mile are counted'
);
is(diningLine([dining('A', off(0.1, 0))], HOME), '1 restaurant or café within ½ mi', 'one is one');
is(
  diningLine([{ ...dining('Far Diner', off(0.7, 0)), distance: '0.7 mi' }], HOME),
  'Nearest restaurant: Far Diner, 0.7 mi',
  'none that close names the nearest'
);
is(
  diningLine(Array.from({ length: 40 }, (_, i) => dining(`R${i}`, off(0.01 * i, 0))), HOME),
  '40 restaurants & cafés within ½ mi',
  'the count is exact: the restaurants are our own, not a first page of answers'
);
is(
  diningLine([dining('A', off(0.1, 0)), dining('B', off(0.2, 0))], HOME, 'vi'),
  '2 nhà hàng và quán cà phê trong vòng ½ dặm',
  'in Vietnamese'
);

/* ---- Restaurants stored on the site (storedPlaces.ts) --------------------- */

is(tileKey(HOME.lat, HOME.lon), '846_-1424', 'a point is in the square its file is named for');
is(tilesAround(HOME, 1), ['846_-1425', '846_-1424'], 'a mile around Newton Centre reaches the square to the west');
is(tilesAround(HOME, 0.01), ['846_-1424'], 'a few yards reach only its own');
is(tilesAround({ lat: 42.35, lon: -71.2 }, 1).length, 4, 'a home on a corner needs all four squares around it');

is(
  parseTile({
    release: 'x',
    places: [
      ['Farmstead Table', 'r', 42.33, -71.19],
      ['  ', 'r', 42.33, -71.19],
      ['No kind', 'x', 42.33, -71.19],
      ['No place', 'c', '42.33', -71.19],
      ['Short', 'c', 42.33],
      'not a row',
      ['Caffè Nero', 'c', 42.35, -71.21],
    ],
  }),
  [
    { name: 'Farmstead Table', kind: 'r', lat: 42.33, lon: -71.19 },
    { name: 'Caffè Nero', kind: 'c', lat: 42.35, lon: -71.21 },
  ],
  'a square is read row by row, and a row of the wrong shape is skipped'
);
is(parseTile(null), [], 'and a file that is not a square is nothing');

const at = (name: string, kind: StoredPlace['kind'], north: number): StoredPlace => ({ name, kind, ...off(north, 0) });
const stored = [at('Far', 'r', 0.9), at('Near', 'c', 0.05), at('Mid', 'f', 0.3), at('Too far', 'r', 1.5)];
const found = storedDining(stored, HOME);
is(found.map((p) => p.name), ['Near', 'Mid', 'Far'], 'nearest first, and nothing past a mile');
is(found.map((p) => p.note), ['Café', 'Fast food', 'Restaurant'], 'each says what it is');
is(found.map((p) => p.distance), ['under 0.1 mi', '0.3 mi', '0.9 mi'], 'and how far');
is(storedDining(stored, HOME, DINING_LOOK_MILES, 'vi').map((p) => p.note), ['Quán cà phê', 'Đồ ăn nhanh', 'Nhà hàng'], 'in Vietnamese');
is(diningOnMap(found, HOME, NEAR.diningMiles).map((p) => p.name), ['Near', 'Mid'], 'the map draws what is within walking distance');
is(
  diningOnMap(storedDining([at('Far', 'r', 0.9)], HOME), HOME, NEAR.diningMiles).map((p) => p.name),
  ['Far'],
  'or, with nothing that close, the nearest, so the line can name it'
);
is(diningOnMap([], HOME, NEAR.diningMiles), [], 'and nothing when there is nothing within a mile');

// The data itself, as committed by scripts/sync-places.py.
const DATA = new URL('../public/data/places/dining/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', DATA), 'utf8'));
const files = readdirSync(DATA).filter((f) => f.endsWith('.json') && f !== 'index.json');
let rowsInFiles = 0;
let misplaced = 0;
let unreadable = 0;
let otherRelease = 0;
for (const file of files) {
  const raw = JSON.parse(readFileSync(new URL(file, DATA), 'utf8'));
  const read = parseTile(raw);
  if (raw.release !== index.release) otherRelease += 1;
  unreadable += raw.places.length - read.length;
  rowsInFiles += read.length;
  misplaced += read.filter((p) => `${tileKey(p.lat, p.lon)}.json` !== file).length;
}
is([files.length, rowsInFiles], [index.tiles, index.places], 'the index counts the squares and the places that are there');
is([misplaced, unreadable, otherRelease], [0, 0, 0], 'every place is in its own square, every row reads, and all are one release');
is(
  Number(/^TILE = (\d+)$/m.exec(readFileSync(new URL('../scripts/sync-places.py', import.meta.url), 'utf8'))?.[1]),
  TILE,
  'the script and the page cut the map into the same squares'
);
const newtonCentre = storedDining(
  tilesAround(HOME, DINING_LOOK_MILES).flatMap((k) => {
    try {
      return parseTile(JSON.parse(readFileSync(new URL(`${k}.json`, DATA), 'utf8')));
    } catch {
      return [];
    }
  }),
  HOME
);
const walk = diningOnMap(newtonCentre, HOME, NEAR.diningMiles).length;
is(walk >= 20, true, `Newton Centre has a real list of restaurants within half a mile (${walk}; 38 on 2026-12-09)`);
is(diningLine([], HOME), null, 'none at all is no line');

is(
  exitLine({ ...dining('I-95 (Route 128)', off(1, 0)), group: 'highways', note: 'Exit 20 · Route 9', distance: '1.8 mi' }),
  'I-95 (Route 128) · Exit 20 · 1.8 mi',
  'a highway as its name, its exit and how far'
);

/* ---- Road miles and routes, worked out by the site (_shared/roads.ts) ------ */

// A square drawn by hand: nodes, and edges as [from, to, km/h, flags].
const handSquare = (nodes: RoadPoint[], edges: [number, number, number, number][]): Square => ({
  n: nodes.flatMap((p) => [Math.round(p.lat * 1e6), Math.round(p.lon * 1e6)]),
  e: edges.flatMap(([a, b, kmh, flags]) => {
    const m = Math.round(metersBetween(nodes[a], nodes[b]));
    return [a, b, m, Math.round((m / (kmh / 3.6)) * 10), flags];
  }),
  k: edges.map(() => 0),
  g: [],
});
// Four corners of a block in Newton: a slow street B-C, a fast road A-D, and a
// home H and a place P each 22 m off a street, nearer B and C than A and D.
const A = { lat: 42.31, lon: -71.195 };
const B = { lat: 42.31, lon: -71.16 };
const C = { lat: 42.34, lon: -71.16 };
const D = { lat: 42.34, lon: -71.195 };
const H = { lat: 42.3102, lon: -71.17 };
const P = { lat: 42.3398, lon: -71.17 };
const block = (dcFlags: number) =>
  new Map([
    [
      squareKey(H.lat, H.lon),
      handSquare(
        [A, B, C, D, { lat: H.lat, lon: -71.199 }, { lat: H.lat, lon: -71.156 }],
        [
          [0, 1, 40, 0], // A-B
          [1, 2, 25, 0], // B-C, slow
          [0, 3, 90, 0], // A-D, fast
          [2, 3, 60, dcFlags], // C-D, with or without a one-way C -> D
          [4, 5, 100, F_NOSNAP | F_MAJOR], // a motorway straight through the home, joined to nothing
        ]
      ),
    ],
  ]);
const KM = 1000 / 1609.344;
const one = async (squares: Map<string, Square>, from: RoadPoint, to: RoadPoint) =>
  (await routeAll(async (k) => squares.get(k) ?? null, to, [{ id: 'h', point: from }])).get('h') ?? null;
const about = (miles: number | undefined, want: number, within: number) =>
  miles !== undefined && Math.abs(miles - want) <= within;

const viaB = (0.82 + 3.34 + 0.82) * KM; // the shorter way, on the slow street
const viaD = (2.06 + 3.34 + 2.06) * KM; // the longer way, on the fast road
const twoWay = await one(block(0), H, P);
is(about(twoWay?.miles, viaD + 0.03, 0.06), true, `the quicker way, not the shorter one (${twoWay?.miles.toFixed(2)} mi; ${viaD.toFixed(2)} by the fast road, ${viaB.toFixed(2)} by the slow street)`);
const oneWay = await one(block(F_ONEWAY), H, P);
is(about(oneWay?.miles, viaB + 0.03, 0.06), true, `a one-way is not driven against its arrow (${oneWay?.miles.toFixed(2)} mi, the long way round)`);
const back = await one(block(F_ONEWAY), P, H);
is(about(back?.miles, viaD + 0.03, 0.06), true, `and is driven with it on the way back (${back?.miles.toFixed(2)} mi)`);
is(
  twoWay !== null && twoWay.path[0].lat === H.lat && twoWay.path[twoWay.path.length - 1].lat === P.lat,
  true,
  'the route runs from the home to the place, starting and ending at their own points'
);
const handGraph = buildGraph(block(0));
const snapped = snap(handGraph, H);
is(snapped !== null && (handGraph.ef[snapped.edge] & F_NOSNAP) === 0, true, 'a trip never starts on a motorway, even one through the home');
is(snapped !== null && Math.round(snapped.off), 22, 'it starts on the street 22 m away, and those meters are in the miles');
is(snap(handGraph, { lat: 42.33, lon: -71.12 }), null, 'an address more than a mile from any street has no route');
is((await routeAll(async () => null, P, [{ id: 'h', point: H }])).size, 0, 'and with no roads at all, no route rather than a made-up one');
let threw = false;
try {
  await routeAll(async () => {
    throw new Error('offline');
  }, P, [{ id: 'h', point: H }]);
} catch {
  threw = true;
}
is(threw, true, 'a square that could not be read is an error, never a route worked out without it');

const greater = squaresForTrip({ lat: 42.33, lon: -71.19 }, { lat: 42.36, lon: -71.06 });
is([greater.major, greater.keys.length], [false, 4 * 5], 'across Greater Boston every street is read');
const springfield = squaresForTrip({ lat: 42.33, lon: -71.19 }, { lat: 42.1, lon: -72.59 });
is([springfield.major, springfield.keys.length], [true, 18], 'to Springfield, the streets at each end and the big roads between');

const wiggle: RoadPoint[] = [
  { lat: 42.33, lon: -71.19 },
  { lat: 42.33001, lon: -71.18 }, // a metre off the straight line
  { lat: 42.33, lon: -71.17 },
  { lat: 42.34, lon: -71.17 }, // a turn north
];
is(decodePolyline(encodePolyline(wiggle)), wiggle, 'a route is written in the encoding the page already reads');
is(simplifyPath(wiggle, 10).length, 3, 'a bend of a metre is dropped from the line, a real turn is kept');

const twoPlaces = [{ lat: 42.355411, lon: -71.057031 }, { lat: 42.3379, lon: -71.1056 }];
const routesAnswer = {
  places: placeSignature(twoPlaces),
  routes: { '73500001': [{ miles: 9.41, path: '_p~iF~ps|U' }, null], '73500002': [{ miles: -1, path: 'x' }, { miles: 3, path: '' }] },
};
is(routesFor(routesAnswer, twoPlaces), { '73500001': [{ miles: 9.41, path: '_p~iF~ps|U' }, null], '73500002': [null, null] },
  'routes are read by home and place, and a broken one is no route');
is(routesFor(routesAnswer, [twoPlaces[1], twoPlaces[0]]), null, 'and routes worked out for other places are not shown under these');

const roadRows = [
  { mls: 'a', point: off(0, 2) }, // 2 mi as the crow flies, 6 by road
  { mls: 'b', point: off(0, 3) }, // 3 mi, 4 by road
  { mls: 'c', point: null },
];
const roadMilesOf: Record<string, number | null> = { a: 6, b: 4 };
const there = placesFrom([{ label: 'Work', address: 'Newton Centre', ...HOME }])[0];
is(sortByPlace(roadRows, there, (r) => roadMilesOf[r.mls] ?? null).map((r) => r.mls), ['b', 'a', 'c'], 'closest by road first');
is(sortByPlace(roadRows, there, (r) => (r.mls === 'a' ? null : roadMilesOf[r.mls])).map((r) => r.mls), ['a', 'b', 'c'],
  'but by the straight line while any home on the map has no road miles, never half and half');
is(tripLine({ drive: { minutes: 38, miles: 9.8 }, transit: null, transitAsked: false }, 'en', 9.41), '38 min drive · 9.4 mi by road',
  'beside Google\'s time the miles are ours, so a card has one road distance');

// The roads themselves, as committed by scripts/sync-roads.py.
const ROADS = new URL('../public/data/roads/', import.meta.url);
const roadIndex = JSON.parse(readFileSync(new URL('index.json', ROADS), 'utf8'));
const roadScript = readFileSync(new URL('../scripts/sync-roads.py', import.meta.url), 'utf8');
const pyNumbers = (name: string) => (new RegExp(`^${name} = (.+)$`, 'm').exec(roadScript)?.[1] ?? '').split(',').map(Number);
is(pyNumbers('TILE'), [ROAD_TILE], 'the script and the router cut the roads into the same squares');
is([...pyNumbers('LAT0, LAT1'), ...pyNumbers('LON0, LON1')], [ROAD_BOX.lat0, ROAD_BOX.lat1, ROAD_BOX.lon0, ROAD_BOX.lon1],
  'and agree where there are roads');
is(['F_ONEWAY', 'F_NOSNAP', 'F_MAJOR', 'F_RESTRICTED'].map((f) => Number(new RegExp(`^${f} = (\\d+)`, 'm').exec(roadScript)?.[1])),
  [F_ONEWAY, F_NOSNAP, F_MAJOR, F_RESTRICTED], 'and on what each flag means');
const squareFiles = readdirSync(new URL('t/', ROADS)).filter((f) => f.endsWith('.json'));
let roadBytes = statSync(new URL('major.json', ROADS)).size;
let badSquares = 0;
let strayNodes = 0;
let badNames = 0;
for (const file of squareFiles) {
  const url = new URL(`t/${file}`, ROADS);
  roadBytes += statSync(url).size;
  const square = parseSquare(JSON.parse(readFileSync(url, 'utf8')));
  if (!square) {
    badSquares += 1;
    continue;
  }
  if (!/^-?\d+_-?\d+\.json$/.test(file)) badNames += 1;
  for (let i = 0; i < square.n.length; i += 2) {
    const lat = square.n[i] / 1e6;
    const lon = square.n[i + 1] / 1e6;
    if (lat < ROAD_BOX.lat0 - 0.5 || lat > ROAD_BOX.lat1 + 0.5 || lon < ROAD_BOX.lon0 - 0.5 || lon > ROAD_BOX.lon1 + 0.5) strayNodes += 1;
  }
}
is([squareFiles.length, roadBytes], [roadIndex.squares, roadIndex.bytes], 'the index counts the squares and the bytes that are there');
is([badSquares, badNames, strayNodes], [0, 0, 0], 'every square reads, is named for its place, and holds Massachusetts');
is(parseSquare(JSON.parse(readFileSync(new URL('major.json', ROADS), 'utf8'))) !== null, true, 'and so do the big roads');
is(readFileSync(new URL('NOTICE.md', ROADS), 'utf8').includes('Open Database License'), true, 'the licence travels with the roads');

const loadRoads = async (key: string): Promise<Square | null> => {
  try {
    return parseSquare(JSON.parse(readFileSync(new URL(key === 'major' ? 'major.json' : `t/${key}.json`, ROADS), 'utf8')));
  } catch {
    return null;
  }
};
const roadMilesBetween = async (from: RoadPoint, to: RoadPoint) =>
  (await routeAll(loadRoads, to, [{ id: 'h', point: from }])).get('h')?.miles ?? null;

const beaconA = { lat: 42.353662, lon: -71.07903 };
const beaconB = { lat: 42.351784, lon: -71.085992 };
const [withArrow, against] = [await roadMilesBetween(beaconA, beaconB), await roadMilesBetween(beaconB, beaconA)];
is(withArrow !== null && against !== null && withArrow < 0.5 && against > 1, true,
  `Beacon Street is one-way outbound: ${withArrow?.toFixed(2)} mi one way, ${against?.toFixed(2)} mi back round the block`);

// Eight trips from real listings, against OSRM (the open route engine) run on
// OpenStreetMap's Massachusetts file on 2026-12-11. Measured over 200 trips
// that day: 0.3% apart at the median, within 5.5% on nine in ten.
const FEDERAL = { lat: 42.35541, lon: -71.05703 };
const LONGWOOD = { lat: 42.3379, lon: -71.1056 };
const FRAMINGHAM = { lat: 42.2985, lon: -71.4393 };
const fixtures: [RoadPoint, RoadPoint, number][] = [
  [{ lat: 42.39128, lon: -71.22651 }, { lat: 42.4854, lon: -71.1899 }, 8.54],
  [{ lat: 42.20282, lon: -71.24875 }, FRAMINGHAM, 15.49],
  [{ lat: 42.39132, lon: -71.11294 }, FEDERAL, 5.04],
  [{ lat: 42.45606, lon: -71.08138 }, { lat: 42.36248, lon: -71.08623 }, 7.51],
  [{ lat: 42.2659, lon: -70.96959 }, LONGWOOD, 11.25],
  [{ lat: 42.31142, lon: -71.20682 }, FEDERAL, 11.09],
  [{ lat: 42.31504, lon: -71.09397 }, LONGWOOD, 2.17],
  [{ lat: 42.45081, lon: -71.22689 }, FRAMINGHAM, 19.73],
];
for (const [from, to, osrm] of fixtures) {
  const miles = await roadMilesBetween(from, to);
  const apart = miles === null ? null : Math.abs(miles - osrm) / osrm;
  is(apart !== null && apart <= 0.08, true,
    `${from.lat},${from.lon} to ${to.lat},${to.lon}: ${miles?.toFixed(2)} mi by our roads, ${osrm} by OSRM`);
}

/* ---- The T's lines --------------------------------------------------------- */

// Google's own example of the encoding.
is(
  decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'),
  [
    { lat: 38.5, lon: -120.2 },
    { lat: 40.7, lon: -120.95 },
    { lat: 43.252, lon: -126.453 },
  ],
  'a polyline decodes to its points'
);
is(decodePolyline('_p~iF~ps|U_ulL'), [{ lat: 38.5, lon: -120.2 }], 'a cut-off one stops at the last whole point');
is(decodePolyline(''), [], 'and an empty one is no points');

const lines = transitLines({
  data: [
    { id: 'Red-1-0', attributes: { direction_id: 0 }, relationships: { route: { data: { id: 'Red' } }, representative_trip: { data: { id: 't1' } } } },
    { id: 'Red-1-1', attributes: { direction_id: 1 }, relationships: { route: { data: { id: 'Red' } }, representative_trip: { data: { id: 't2' } } } },
    { id: 'CR-Needham-0', attributes: { direction_id: 0 }, relationships: { route: { data: { id: 'CR-Needham' } }, representative_trip: { data: { id: 't3' } } } },
    { id: 'CR-Foxboro-0', attributes: { direction_id: 0 }, relationships: { route: { data: { id: 'CR-Foxboro' } }, representative_trip: { data: { id: 't4' } } } },
  ],
  included: [
    { type: 'route', id: 'Red', attributes: { color: 'DA291C', long_name: 'Red Line', type: 1 } },
    { type: 'route', id: 'CR-Needham', attributes: { color: '80276C', long_name: 'Needham Line', type: 2 } },
    { type: 'route', id: 'CR-Foxboro', attributes: { color: '80276C', long_name: 'Foxboro Event Service', type: 2 } },
    { type: 'trip', id: 't1', relationships: { shape: { data: { id: 's1' } } } },
    { type: 'trip', id: 't2', relationships: { shape: { data: { id: 's2' } } } },
    { type: 'trip', id: 't3', relationships: { shape: { data: { id: 's3' } } } },
    { type: 'trip', id: 't4', relationships: { shape: { data: { id: 's4' } } } },
    { type: 'shape', id: 's1', attributes: { polyline: '_p~iF~ps|U_ulLnnqC' } },
    { type: 'shape', id: 's2', attributes: { polyline: '_p~iF~ps|U_ulLnnqC' } },
    { type: 'shape', id: 's3', attributes: { polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } },
    { type: 'shape', id: 's4', attributes: { polyline: '_p~iF~ps|U_ulLnnqC' } },
  ],
});
is(lines.map((l) => l.name), ['Needham Line', 'Red Line'], 'commuter rail is drawn first, under the subway, and the event service not at all');
is(lines.find((l) => l.id === 'Red')?.paths.length, 1, 'one direction of each line is drawn, not the same track twice');
is(lines.find((l) => l.id === 'Red')?.color, '#DA291C', "in the MBTA's own colour");
is(lines.find((l) => l.id === 'CR-Needham')?.kind, 'commuter', 'and the commuter rail knows it is (so it is dashed)');

/* ---- Who it is for -------------------------------------------------------- */

is(pageHeading(['Tammy']), 'Homes for Tammy', 'the heading names them');
is(pageHeading(['Tammy', 'Matthew']), 'Homes for Tammy and Matthew', 'both of a couple');
is(pageHeading(['A', 'B', 'C']), 'Homes for A, B and C', 'or more');
is(pageHeading([]), 'Homes for you', 'and nobody, when the message named nobody');
is(goneNotice(['12 Elm St, Newton']), 'No longer listed: 12 Elm St, Newton.', 'a home that has left the feed is named');
is(goneNotice([]), null, 'and none is no line');

/* ---- In Vietnamese -------------------------------------------------------- */

is(pageHeading(['Tammy', 'Matthew'], 'vi'), 'Nhà chọn cho Tammy và Matthew', 'the heading in Vietnamese joins a couple with "và"');
is(pageHeading([], 'vi'), 'Nhà chọn cho anh/chị', 'and addresses nobody named as anh/chị');
const vStation = { id: 's', group: 'transit', name: 'Newton Centre', note: 'Green Line', distance: '0.4 mi', lat: 0, lon: 0, show: true } as Place;
is(stationLine(vStation, 'vi'), 'Newton Centre · Green Line · 0.4 dặm', 'a station keeps its name and line, and the distance is in dặm');
const vExit = { id: 'e', group: 'highway', name: 'I-95 (Route 128)', note: 'Exit 20 · Route 9', distance: '1.8 mi', lat: 0, lon: 0, show: true } as Place;
is(exitLine(vExit, 'vi'), 'I-95 (Route 128) · Lối ra 20 · 1.8 dặm', 'an exit is a Lối ra; the road keeps the name on its signs');
is(exitLine(vExit), 'I-95 (Route 128) · Exit 20 · 1.8 mi', 'and the English is unchanged');
is(
  busLine({ routes: ['52', '59'], stops: [{ id: 'b', name: 'Centre St', lat: 0, lon: 0, miles: 0.1 }] }, 'vi'),
  'Xe buýt 52, 59 · trạm cách 0.1 dặm',
  'buses in Vietnamese'
);
is(goneNotice(['12 Elm St, Newton'], 'vi'), 'Không còn rao: 12 Elm St, Newton.', 'a home that has left the feed, in Vietnamese');
is(milesText(0.05, 'vi'), 'dưới 0.1 dặm', '"under" is dưới');

/* ---- Google: what the page says ----------------------------------------- */

is(GOOGLE_HOMES_MAX, MAX_POINTS, 'the page and the server agree on how many homes one question may be about');

is([minutesText(38), minutesText(60), minutesText(65)], ['38 min', '1 hr', '1 hr 5 min'], 'minutes as people say them');
is([minutesText(65, 'vi'), minutesText(120, 'vi')], ['1 giờ 5 phút', '2 giờ'], 'and in Vietnamese');
const both = { drive: { minutes: 38, miles: 9.8 }, transit: { minutes: 52, miles: 11 } };
is(tripLine(both), '38 min drive · 52 min by transit · 9.8 mi by road', 'a trip in one line, the road distance from the drive');
is(tripLine(both, 'vi'), '38 phút lái xe · 52 phút đi tàu/xe buýt · quãng đường 9.8 dặm', 'and in Vietnamese');
is(
  tripLine({ drive: { minutes: 38, miles: 9.8 }, transit: null }),
  '38 min drive · no transit route · 9.8 mi by road',
  'no transit route is said, never shown as a time'
);
is(tripLine({ drive: null, transit: { minutes: 52, miles: null } }), '52 min by transit', 'transit alone');
is(tripLine(null), null, 'nothing from Google is no line: the page falls back to the straight line');

const work: ClientPlace = { label: 'Work', address: '1 Main St, Boston', ...off(6, 6) };
const school: ClientPlace = { label: 'School', address: '2 Elm St, Newton', ...off(-1, 0) };
is(placeSignature([{ lat: 42.3294441, lon: -71.19250004 }]), ['42.32944,-71.1925'], 'a place is matched at the five decimals the server keeps');
const answer = {
  places: placeSignature([work, school]),
  trips: {
    A: [{ drive: { minutes: 30, miles: 9 }, transit: null }, { drive: null, transit: null }],
    B: [{ drive: { minutes: -3, miles: 1 }, transit: { minutes: 40, miles: 'far' } }],
  },
};
is(
  tripsFor(answer, [work, school]),
  {
    A: [{ drive: { minutes: 30, miles: 9 }, transit: null }, null],
    B: [{ drive: null, transit: { minutes: 40, miles: null } }, null],
  },
  'an answer is read defensively: a negative time and a word for miles are dropped, and a missing place is null'
);
is(tripsFor(answer, [school, work]), null, 'times for Work are never put under School after the client reorders them');
is(tripsFor(answer, [work]), null, 'nor kept after a place is removed');
is(tripsFor({ trips: {} }, [work]), null, 'and an answer that does not say which places it is for is not used');

// This month's free transit times spent: drive times only, and no "no route".
const driveOnly = tripsFor(
  { places: placeSignature([work]), asked: { drive: true, transit: false }, trips: { A: [{ drive: { minutes: 30, miles: 9 }, transit: null }] } },
  [work]
);
is(driveOnly?.A[0]?.transitAsked, false, 'a mode the server did not ask is marked as not asked');
is(tripLine(driveOnly?.A[0]), '30 min drive · 9.0 mi by road', 'and its blank is not called "no transit route"');
is(
  tripLine(tripsFor({ places: placeSignature([work]), asked: { drive: true, transit: true }, trips: { A: [{ drive: { minutes: 30, miles: 9 }, transit: null }] } }, [work])?.A[0]),
  '30 min drive · no transit route · 9.0 mi by road',
  'while a transit time asked for and not found still says so'
);

const rowsAt = [
  { mls: 'far', point: off(5, 5) },
  { mls: 'none', point: null },
  { mls: 'near', point: off(0.2, 0) },
  { mls: 'slow', point: off(1, 0) },
];
const drives: Record<string, number | null> = { far: 25, none: null, near: 40, slow: null };
is(
  sortByTrip(rowsAt, school, (mls) => drives[mls]).map((r) => r.mls),
  ['far', 'near', 'none', 'slow'],
  'with times, the quickest drive first and a home without one after, in Kevin\'s order'
);
is(
  sortByTrip(rowsAt, school, () => null).map((r) => r.mls),
  sortByPlace(rowsAt, school).map((r) => r.mls),
  'without any times it is the straight line, as before'
);

/* ---- Google: what the server asks --------------------------------------- */

const rush = (iso: string) => nextRushHour(new Date(iso)).toISOString();
is(rush('2026-12-09T11:00:00Z'), '2026-12-09T13:00:00.000Z', 'a Wednesday at 6 AM asks for 8 AM that morning (EST)');
is(rush('2026-12-09T12:45:00Z'), '2026-12-10T13:00:00.000Z', 'at 7:45 it is too late, so Thursday');
is(rush('2026-12-11T05:30:00Z'), '2026-12-11T13:00:00.000Z', 'just after midnight on a Friday is that Friday');
is(rush('2026-12-11T23:00:00Z'), '2026-12-14T13:00:00.000Z', 'a Friday evening is Monday');
is(rush('2026-12-12T15:00:00Z'), '2026-12-14T13:00:00.000Z', 'and so is a Saturday');
is(rush('2026-07-15T09:00:00Z'), '2026-07-15T12:00:00.000Z', 'in summer 8 AM is 12:00 UTC (EDT)');
is(rush('2027-03-12T23:00:00Z'), '2027-03-15T12:00:00.000Z', 'a Friday before the clocks go forward asks for Monday, on summer time');
is(rush('2026-11-01T03:00:00Z'), '2026-11-02T13:00:00.000Z', 'and a Saturday night before they go back asks for Monday, on winter time');

is(
  tripsFrom(
    [
      { duration: '1830s', distanceMeters: 15771, condition: 'ROUTE_EXISTS' },
      { originIndex: 1, duration: '20s' },
      { originIndex: 1, destinationIndex: 1, condition: 'ROUTE_NOT_FOUND' },
      { originIndex: 2, destinationIndex: 0, duration: '600s', status: { code: 8 } },
      { originIndex: 5, duration: '60s' },
      { originIndex: 2, destinationIndex: 1, duration: '0s' },
    ],
    3,
    2
  ),
  [
    [{ minutes: 31, miles: 9.8 }, null],
    [{ minutes: 1, miles: null }, null],
    [null, null],
  ],
  'a matrix read as [home][place]: an omitted index is 0, and no route, a refusal, an index out of range and a zero time are all null'
);

const departAt = new Date('2026-12-14T13:00:00Z');
const drive = matrixBody([HOME], [work], 'drive', departAt);
const transit = matrixBody([HOME], [work], 'transit', departAt);
is([drive.travelMode, drive.routingPreference], ['DRIVE', 'TRAFFIC_AWARE'], 'the drive is asked with traffic');
is([transit.travelMode, 'routingPreference' in transit], ['TRANSIT', false], 'transit without (it takes none)');
is(drive.departureTime, '2026-12-14T13:00:00.000Z', 'both leave at the rush hour');

/* ---- Google: what each request is counted as ----------------------------- */
// The database's counter (google_take) holds the limits; these are what is
// asked of it, and they must be what Google bills, or the count runs short.
is([matrixSku('drive'), matrixSku('transit')], ['matrix_pro', 'matrix_essentials'],
  'a drive with traffic counts as Pro, transit as Essentials');
is(matrixUnits(8, 3), 24, 'a matrix counts every home times every place, as Google bills it');
is(
  drive.origins[0].waypoint.location.latLng,
  { latitude: HOME.lat, longitude: HOME.lon },
  'from the home, by its point'
);

/* ---- Google: what the server lets in ------------------------------------ */

const onMessage = ['111111', '222222'];
is(
  cleanHomePoints([{ mls: '111111', lat: 42.3294441, lon: -71.192504 }], onMessage),
  [{ mls: '111111', lat: 42.32944, lon: -71.1925 }],
  'a home on the message, inside Massachusetts, is let through, to five decimals'
);
is(cleanHomePoints([{ mls: '999999', lat: 42.33, lon: -71.19 }], onMessage), null, 'a home not on the message refuses the whole request');
is(cleanHomePoints([{ mls: '111111', lat: 42.33, lon: -71.19 }, { mls: '111111', lat: 42.33, lon: -71.19 }], onMessage), null, 'as does the same home twice');
is(cleanHomePoints([{ mls: '111111', lat: 40.7, lon: -74 }], onMessage), null, 'and a point outside Massachusetts');
is(cleanHomePoints([{ mls: '111111', lat: '42.33', lon: -71.19 }], onMessage), null, 'and a coordinate that is not a number');
is(cleanHomePoints([], onMessage), null, 'and none at all');
is(
  cleanHomePoints(
    Array.from({ length: MAX_POINTS + 1 }, (_, i) => ({ mls: String(100000 + i), lat: 42.33, lon: -71.19 })),
    Array.from({ length: MAX_POINTS + 1 }, (_, i) => String(100000 + i))
  ),
  null,
  'and more homes than one question may be about'
);

/* ---- The language the page is written in -------------------------------- */

const langRow = { clients: [], homes: [], note: null, places: [], created_at: '2026-12-09T00:00:00Z' };
is(pageOf({ ...langRow, language: 'vi' }).language, 'vi', 'a Vietnamese message makes a Vietnamese page');
is(pageOf({ ...langRow, language: 'fr' }).language, 'en', 'anything else is English');
is(pageOf(langRow).language, 'en', 'and so is a message from before there was a choice');

for (const [code, words] of Object.entries(CARD_STATUSES_VI)) {
  is(words, statusLabel(code, 'vi'), `the card on the page and Kevin's text call ${code} the same in Vietnamese`);
}

/* ---- Google this month, on Kevin's page --------------------------------- */

const usage = [
  { sku: 'matrix_pro', used_month: 4500, used_today: 40, month_cap: 4500, day_cap: 1125, free_month: 5000, resets_on: '2027-01-01' },
  { sku: 'maps', used_month: 1234, used_today: 2250, month_cap: 9000, day_cap: 2250, free_month: 10000, resets_on: '2027-01-01' },
  { sku: 'places_text', used_month: 0, used_today: 0, month_cap: 4500, day_cap: 1125, free_month: 5000, resets_on: '2027-01-01' },
  { sku: 'matrix_essentials', used_month: 90, used_today: 9, month_cap: 9000, day_cap: 2250, free_month: 10000, resets_on: '2027-01-01' },
  { sku: 'geocode', used_month: 1, used_today: 1, month_cap: 10, day_cap: 2, free_month: 10, resets_on: '2027-01-01' },
];
const allowance = allowanceLines(usage);
is(allowance.map((l) => l.label), ['Map loads', 'Drive times', 'Transit times'],
  'the three kinds in the page\'s order, whatever order they come in, and nothing it does not know (not the restaurant count it no longer asks for)');
is([allowance[0].month, allowance[0].today], ['1,234 of 9,000 this month', '2,250 of 2,250 today'], 'counts against the site\'s own limits');
is(allowance.map((l) => l.stopped), ['day', 'month', null], 'a limit reached says which one');
is(allowance.map((l) => l.percent), [14, 100, 1], 'and how far through the month, for the bar');
is(stoppedText('month'), 'Used up for this month: pages use the free version.', 'a spent month says the pages fall back');
is(stoppedText(null), null, 'and nothing is said while there is room');
is(resetLine('2027-01-01'), 'Starts again January 1, at midnight Pacific time, when Google’s own month starts.',
  'the month starts again on Google\'s clock, the date as written');
is(resetLine('soon'), null, 'and a date it cannot read is left out');

if (failures > 0) {
  console.error(`\n${failures} failed.`);
  process.exit(1);
}
console.log('\nAll passed.');
