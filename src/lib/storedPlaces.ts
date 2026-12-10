/**
 * Restaurants and cafés that the site keeps itself, for /picks: which stored
 * squares a home needs, how to read one, and what is near the home. PURE, like
 * around.ts: no network, no DOM, so `node scripts/picks-check.ts` runs it.
 *
 * Kevin asked on 2026-12-09 for a map that does not depend on Google. Google's
 * terms forbid keeping what it returns, so the restaurants come from the
 * Overture Maps Foundation's open places data instead (Meta, Microsoft,
 * Foursquare and others, licensed to be kept and shared). scripts/sync-places.py
 * writes Massachusetts' restaurants and cafés into public/data/places/dining/,
 * one small file per square, and a GitHub Action refreshes them monthly. The
 * page fetches only the squares around its homes, from our own site.
 *
 * Measured 2026-12-09 within half a mile: Newton Centre 38 (OpenStreetMap,
 * which the page used before, 15), Wendell St, Cambridge 92 (40, the most it
 * was asked for), Needham Center 36 (19).
 */
import { formatMiles, milesBetween, type LatLon, type Place } from './around.ts';

/** Squares per degree. sync-places.py's TILE must say the same. */
export const TILE = 20;

/** Where the squares are served from. */
export const DINING_PATH = '/data/places/dining';

/** How far the page looks for a restaurant: far enough to name the nearest when none is within walking distance. */
export const DINING_LOOK_MILES = 1;

/** r restaurant, f fast food, c café or coffee shop. */
export type DiningKind = 'r' | 'f' | 'c';

export interface StoredPlace {
  name: string;
  kind: DiningKind;
  lat: number;
  lon: number;
}

/** "847_-1422": the square a point is in, which is also its file's name. */
export const tileKey = (lat: number, lon: number): string =>
  `${Math.floor(lat * TILE)}_${Math.floor(lon * TILE)}`;

const MILES_PER_DEGREE_LAT = 69.05;

/**
 * Every square a circle of `miles` around the home touches: its own, and as many
 * neighbours as the circle reaches. A mile is about a third of a square north to
 * south here, so this is one to four squares.
 */
export const tilesAround = (home: LatLon, miles: number): string[] => {
  const dLat = miles / MILES_PER_DEGREE_LAT;
  const dLon = miles / (MILES_PER_DEGREE_LAT * Math.cos((home.lat * Math.PI) / 180));
  const keys: string[] = [];
  for (let la = Math.floor((home.lat - dLat) * TILE); la <= Math.floor((home.lat + dLat) * TILE); la++) {
    for (let lo = Math.floor((home.lon - dLon) * TILE); lo <= Math.floor((home.lon + dLon) * TILE); lo++) {
      keys.push(`${la}_${lo}`);
    }
  }
  return keys;
};

const KINDS = new Set<string>(['r', 'f', 'c']);

/**
 * A square's file, read defensively: `{release, places: [[name, kind, lat, lon], …]}`.
 * A row that is not that shape is skipped, not trusted.
 */
export const parseTile = (json: unknown): StoredPlace[] => {
  const rows = (json as { places?: unknown } | null)?.places;
  if (!Array.isArray(rows)) return [];
  const out: StoredPlace[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const [name, kind, lat, lon] = row;
    if (typeof name !== 'string' || !name.trim() || typeof kind !== 'string' || !KINDS.has(kind)) continue;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ name: name.trim(), kind: kind as DiningKind, lat, lon });
  }
  return out;
};

const KIND_NOTE: Record<'en' | 'vi', Record<DiningKind, string>> = {
  en: { r: 'Restaurant', f: 'Fast food', c: 'Café' },
  vi: { r: 'Nhà hàng', f: 'Đồ ăn nhanh', c: 'Quán cà phê' },
};

/** The stored places within `miles` of the home, nearest first, as the page's rows. */
export const storedDining = (
  rows: StoredPlace[],
  home: LatLon,
  miles: number = DINING_LOOK_MILES,
  lang: 'en' | 'vi' = 'en'
): Place[] =>
  rows
    .map((p) => ({ p, miles: milesBetween(home, p) }))
    .filter((x) => x.miles <= miles)
    .sort((a, b) => a.miles - b.miles || a.p.name.localeCompare(b.p.name))
    .map(({ p, miles: m }, i) => ({
      id: `dining-${i}-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      group: 'dining' as const,
      name: p.name,
      note: KIND_NOTE[lang][p.kind],
      distance: formatMiles(m),
      lat: p.lat,
      lon: p.lon,
      show: true,
    }));

/**
 * What the map draws and the line counts: every place within `walk` miles, or,
 * when there is none that close, the single nearest, so the line can name it.
 * `places` is nearest first, as storedDining returns it.
 */
export const diningOnMap = (places: Place[], home: LatLon, walk: number): Place[] => {
  const close = places.filter((p) => p.lat !== null && p.lon !== null && milesBetween(home, { lat: p.lat, lon: p.lon }) <= walk);
  return close.length > 0 ? close : places.slice(0, 1);
};
