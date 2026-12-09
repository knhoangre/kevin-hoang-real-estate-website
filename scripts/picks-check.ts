/**
 * Assertions for the client's own page for a Send listings message, /picks:
 * what it says about each home, and what the server lets leave and come back.
 *
 *   node scripts/picks-check.ts
 *
 * Node runs the TypeScript directly (type stripping, Node 23+), so this imports
 * the modules the page and the edge function run rather than copies of them.
 */
import { readFileSync } from 'node:fs';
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
} from '../supabase/functions/_shared/listingPage.ts';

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
  diningLine(Array.from({ length: 12 }, (_, i) => dining(`R${i}`, off(0.03 * i, 0))), HOME),
  '12+ restaurants & cafés within ½ mi',
  'twelve is the most asked for, so it reads as at least twelve'
);
is(diningLine([], HOME), null, 'none at all is no line');

is(
  exitLine({ ...dining('I-95 (Route 128)', off(1, 0)), group: 'highways', note: 'Exit 20 · Route 9', distance: '1.8 mi' }),
  'I-95 (Route 128) · Exit 20 · 1.8 mi',
  'a highway as its name, its exit and how far'
);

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

if (failures > 0) {
  console.error(`\n${failures} failed.`);
  process.exit(1);
}
console.log('\nAll passed.');
