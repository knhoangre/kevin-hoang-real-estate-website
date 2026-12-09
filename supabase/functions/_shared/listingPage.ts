/**
 * The client's own page for a Send listings message, /picks?k=<share_key>: the
 * rules the listing-page function applies, kept pure so
 * `node scripts/picks-check.ts` can run them.
 *
 * WHAT LEAVES. The row holds the people on the message — names, emails, phone
 * numbers, CRM ids — and the page is opened by anyone holding the link, which a
 * client may forward. So the page gets FIRST NAMES (for "Homes for Tammy"), the
 * note Kevin wrote to them, the homes and the places they typed, and nothing
 * else: not an email, not a phone number, not the row's id.
 */
import { SITE_ORIGIN, isLang, type Lang } from './listingEmail.ts';

/** 16 URL-safe characters: listing_send_key() in 20261209100000_listing_send_page. */
export const SHARE_KEY = /^[A-Za-z0-9_-]{16}$/;

export const isShareKey = (value: unknown): value is string =>
  typeof value === 'string' && SHARE_KEY.test(value);

/**
 * The page's address, for the text and the email. No utm on it: the key is the
 * whole point of the link, it is read on a phone, and GA4 is sent the path alone.
 */
export const pageUrl = (key: string): string => `${SITE_ORIGIN}/picks?k=${key}`;

/** "Tammy", "Matthew" from the stored people, once each, in Kevin's order. */
export const firstNames = (raw: unknown): string[] => [
  ...new Set(
    (Array.isArray(raw) ? raw : []).flatMap((entry) => {
      const name = (entry as { name?: unknown } | null)?.name;
      if (typeof name !== 'string') return [];
      const first = name.trim().split(/\s+/)[0];
      return first ? [first.slice(0, 40)] : [];
    })
  ),
];

/** What the page draws for a home until the live row arrives, and names one that is gone. */
export interface PageHome {
  mlsNumber: string;
  address: string;
  town: string;
  state: string;
  zip: string;
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

export const homesOf = (raw: unknown): PageHome[] =>
  (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const e = entry as Record<string, unknown>;
    if (typeof e.mlsNumber !== 'string' || !/^\d{5,12}$/.test(e.mlsNumber)) return [];
    return [
      {
        mlsNumber: e.mlsNumber,
        address: text(e.address, 160),
        town: text(e.town, 80),
        state: text(e.state, 2),
        zip: text(e.zip, 10),
      },
    ];
  });

/* -------------------------------------------------------------------------- */
/* The places a client types                                                   */
/* -------------------------------------------------------------------------- */

export const MAX_PLACES = 3;
export const MAX_LABEL = 40;
export const MAX_ADDRESS = 120;

/**
 * Massachusetts, with a little room. The address box is the Commonwealth's own
 * locator, so nothing outside this can come from the page; anything that does
 * was not typed into it. A DELIBERATE MIRROR of PLACE_BOUNDS in src/lib/picks.ts,
 * and picks-check.ts asserts the two agree.
 */
export const PLACE_BOUNDS = { south: 41.2, north: 42.9, west: -73.6, east: -69.9 } as const;

export interface PagePlace {
  label: string;
  address: string;
  lat: number;
  lon: number;
}

const inBounds = (lat: number, lon: number): boolean =>
  lat >= PLACE_BOUNDS.south &&
  lat <= PLACE_BOUNDS.north &&
  lon >= PLACE_BOUNDS.west &&
  lon <= PLACE_BOUNDS.east;

/** To about a metre, which is far finer than the locator is right to. */
const round5 = (n: number): number => Math.round(n * 1e5) / 1e5;

/**
 * The places as the client sent them, or null to refuse the request. All or
 * nothing: the page validated them already, so anything malformed did not come
 * from it, and saving half of what was sent would be stranger than saving none.
 */
export const cleanPlaces = (raw: unknown): PagePlace[] | null => {
  if (!Array.isArray(raw) || raw.length > MAX_PLACES) return null;
  const out: PagePlace[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as Record<string, unknown>;
    const lat = e.lat;
    const lon = e.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inBounds(lat, lon)) return null;
    const address = text(e.address, MAX_ADDRESS);
    if (!address) return null;
    out.push({ label: text(e.label, MAX_LABEL), address, lat: round5(lat), lon: round5(lon) });
  }
  return out;
};

/** A stored `places` column, read back. Anything that would not pass now is dropped. */
export const placesOf = (raw: unknown): PagePlace[] =>
  (Array.isArray(raw) ? raw : []).flatMap((entry) => cleanPlaces([entry]) ?? []).slice(0, MAX_PLACES);

/* -------------------------------------------------------------------------- */
/* Where the page says the homes are                                           */
/* -------------------------------------------------------------------------- */

/** A message holds at most twenty homes (MAX_HOMES in src/lib/listingSend.ts). */
export const MAX_POINTS = 20;

export interface HomePoint {
  mls: string;
  lat: number;
  lon: number;
}

/**
 * The homes' coordinates as the page sent them, for Google's restaurants and
 * travel times — or null to refuse the request. The page works them out (our own
 * geocodes, then the Commonwealth's locator), so the server takes them; what it
 * will not take is a point for a home that is not on THIS message, or one
 * outside Massachusetts. That keeps a working link from being a way to ask
 * Google arbitrary questions on Kevin's allowance. All or nothing, like places.
 */
export const cleanHomePoints = (raw: unknown, onMessage: string[]): HomePoint[] | null => {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_POINTS) return null;
  const allowed = new Set(onMessage);
  const seen = new Set<string>();
  const out: HomePoint[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const { mls, lat, lon } = entry as Record<string, unknown>;
    if (typeof mls !== 'string' || !allowed.has(mls) || seen.has(mls)) return null;
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inBounds(lat, lon)) return null;
    seen.add(mls);
    out.push({ mls, lat: round5(lat), lon: round5(lon) });
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* The answer                                                                  */
/* -------------------------------------------------------------------------- */

export interface PageRow {
  clients: unknown;
  homes: unknown;
  note: string | null;
  places: unknown;
  language?: unknown;
  created_at: string;
}

export interface Page {
  valid: true;
  names: string[];
  note: string | null;
  homes: PageHome[];
  places: PagePlace[];
  /** The page is written in the message's language: English or Vietnamese. */
  language: Lang;
  madeAt: string;
}

/** Everything that leaves, built from a whitelist rather than by removing fields. */
export const pageOf = (row: PageRow): Page => ({
  valid: true,
  names: firstNames(row.clients),
  note: row.note?.trim() ? row.note.trim() : null,
  homes: homesOf(row.homes),
  places: placesOf(row.places),
  language: isLang(row.language) ? row.language : 'en',
  madeAt: row.created_at,
});
