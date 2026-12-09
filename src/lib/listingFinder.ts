/**
 * Send listings' search: what a client wants — single family, a price range,
 * A/C, gas heat, a size — turned into the question the listings table is asked.
 * Kevin asked on 2026-12-09 to narrow homes down for a client and pick them on a
 * map. PURE — no network — so `node scripts/send-listings-check.ts` runs it;
 * listingFinderFetch.ts does the asking.
 *
 * A/C AND HEATING ARE CODES, AND THE CODES DEPEND ON THE KIND OF HOME. MLS PIN
 * stores `cooling` and `heating` as comma-separated letters, and the same letter
 * means different things by property type: gas heat is N on a single-family, I on
 * a condo or multi-family and C on a rental. So a feature is a set of LABELS here
 * ("Gas"), turned into each type's own codes from the codebook (idx-codes.ts),
 * and the filter is one branch per type: `prop_type = SF AND heating has N`, OR
 * `prop_type = CC AND heating has I`, and so on. Testing one letter across types
 * would match condos with hot water baseboard as "gas".
 *
 * Rentals carry no A/C codes at all (the codebook has no COOLING for them), so
 * the A/C choice is not offered for rent.
 *
 * `criteria` is saved on the message (20261210100000_listing_send_language), and
 * criteriaFrom() is how it is read back: anything it does not recognise is
 * dropped, so a search saved before a field existed still opens.
 */
import { IDX_CODES, type IdxPropType } from './idx-codes.ts';

export type FinderKind = 'sale' | 'rent';
export type SaleType = 'SF' | 'CC' | 'MF';
export type AcChoice = 'any' | 'central';
export type HeatFuel = 'gas' | 'oil' | 'electric' | 'heatpump' | 'propane';
export type FinderSort = 'price-desc' | 'price-asc' | 'newest';

export interface FinderCriteria {
  kind: FinderKind;
  /** Empty is every kind of home for sale. Ignored for rent. */
  types: SaleType[];
  /** Empty is all of Massachusetts. */
  towns: string[];
  minPrice: number | null;
  maxPrice: number | null;
  /** At least. */
  beds: number | null;
  /** Full baths, at least, as on /search. */
  baths: number | null;
  minSqft: number | null;
  maxSqft: number | null;
  minYear: number | null;
  ac: AcChoice | null;
  /** Any of these. Empty is any heat. */
  heat: HeatFuel[];
  garage: boolean;
  basement: boolean;
  sort: FinderSort;
}

export const BLANK_CRITERIA: FinderCriteria = {
  kind: 'sale',
  types: [],
  towns: [],
  minPrice: null,
  maxPrice: null,
  beds: null,
  baths: null,
  minSqft: null,
  maxSqft: null,
  minYear: null,
  ac: null,
  heat: [],
  garage: false,
  basement: false,
  sort: 'price-desc',
};

export const SALE_TYPES: { value: SaleType; label: string }[] = [
  { value: 'SF', label: 'Single family' },
  { value: 'CC', label: 'Condo' },
  { value: 'MF', label: 'Multi-family' },
];

export const AC_CHOICES: { value: AcChoice; label: string }[] = [
  { value: 'central', label: 'Central air' },
  { value: 'any', label: 'Any A/C' },
];

export const HEAT_CHOICES: { value: HeatFuel; label: string }[] = [
  { value: 'gas', label: 'Gas' },
  { value: 'oil', label: 'Oil' },
  { value: 'electric', label: 'Electric' },
  { value: 'heatpump', label: 'Heat pump' },
  { value: 'propane', label: 'Propane' },
];

export const SORTS: { value: FinderSort; label: string }[] = [
  { value: 'price-desc', label: 'Price, high to low' },
  { value: 'price-asc', label: 'Price, low to high' },
  { value: 'newest', label: 'Newest on the market' },
];

/* -------------------------------------------------------------------------- */
/* Labels → each type's codes                                                  */
/* -------------------------------------------------------------------------- */

/**
 * What counts as A/C. "Any" is every way of cooling a room that a buyer would
 * call air conditioning; the codebook's other entries (None, Other, passive
 * cooling, overhangs, wind, ENERGY STAR, solar) are not.
 */
export const AC_LABELS: Record<AcChoice, string[]> = {
  central: ['Central Air'],
  any: [
    'Central Air',
    'Window AC',
    'Wall AC',
    'Heat Pump',
    'Ductless Mini-Split System',
    'Air Source Heat Pumps (ASHP)',
    'Geothermal Heat Pump',
    'High Seer Heat Pump (12+)',
    '2 Units',
    '3 or More',
    'Individual',
    'Unit Control',
    'Common',
    'Fan Coil',
  ],
};

/** The fuel a home is heated with, as the codebook spells it on each type. */
export const HEAT_LABELS: Record<HeatFuel, string[]> = {
  gas: ['Gas'],
  oil: ['Oil'],
  electric: ['Electric', 'Electric Baseboard'],
  heatpump: [
    'Heat Pump',
    'Air Source Heat Pumps (ASHP)',
    'Ductless Mini-Split System',
    'Ground Source Heat Pump',
    'Geothermal Heat Source',
    'Geothermal Heat Pump',
  ],
  propane: ['Propane', 'Leased Propane Tank'],
};

/** A type's codes for any of these labels, in a stable order. Unknown labels give nothing. */
export const codesFor = (field: 'COOLING' | 'HEATING', type: IdxPropType, labels: string[]): string[] => {
  const book = IDX_CODES[field]?.[type] ?? {};
  const wanted = new Set(labels);
  return Object.entries(book)
    .filter(([, label]) => wanted.has(label))
    .map(([code]) => code)
    .filter((code) => /^[A-Za-z0-9]+$/.test(code))
    .sort();
};

/** "has any of these codes" in a comma-separated column, as a POSIX regex. */
export const hasAnyCode = (codes: string[]): string => `(^|,)(${codes.join('|')})(,|$)`;

/** The property types a search covers. */
export const typesFor = (c: FinderCriteria): IdxPropType[] =>
  c.kind === 'rent' ? ['RN'] : c.types.length > 0 ? [...c.types] : ['SF', 'CC', 'MF'];

/**
 * The A/C and heating filter as a PostgREST `or` — one `and(...)` per property
 * type — or null when neither is asked for. A type with no code for something
 * asked (rentals and A/C; a multi-family and air-source heat pumps) cannot match
 * and is left out; `impossible` says when that left nothing at all.
 */
export const featureFilter = (c: FinderCriteria): { or: string | null; impossible: boolean } => {
  const ac = c.kind === 'rent' ? null : c.ac;
  if (!ac && c.heat.length === 0) return { or: null, impossible: false };
  const heatLabels = c.heat.flatMap((h) => HEAT_LABELS[h]);
  const branches: string[] = [];
  for (const type of typesFor(c)) {
    const parts = [`prop_type.eq.${type}`];
    if (ac) {
      const codes = codesFor('COOLING', type, AC_LABELS[ac]);
      if (codes.length === 0) continue;
      parts.push(`cooling.match."${hasAnyCode(codes)}"`);
    }
    if (heatLabels.length > 0) {
      const codes = codesFor('HEATING', type, heatLabels);
      if (codes.length === 0) continue;
      parts.push(`heating.match."${hasAnyCode(codes)}"`);
    }
    branches.push(`and(${parts.join(',')})`);
  }
  return branches.length === 0 ? { or: null, impossible: true } : { or: branches.join(','), impossible: false };
};

/** A listing's A/C and heat, read back for its row: "Central air · Gas heat". */
export const featureLine = (listing: {
  prop_type: string | null;
  cooling?: string | null;
  heating?: string | null;
  garage_spaces?: number | null;
}): string => {
  const type = (listing.prop_type ?? '') as IdxPropType;
  const has = (field: 'COOLING' | 'HEATING', value: string | null | undefined, labels: string[]) => {
    if (!value) return false;
    const codes = new Set(codesFor(field, type, labels));
    return value.split(',').some((code) => codes.has(code.trim()));
  };
  const parts: string[] = [];
  if (type !== 'RN') {
    if (has('COOLING', listing.cooling, AC_LABELS.central)) parts.push('Central air');
    else if (has('COOLING', listing.cooling, AC_LABELS.any)) parts.push('A/C');
  }
  const fuel = HEAT_CHOICES.find((h) => has('HEATING', listing.heating, HEAT_LABELS[h.value]));
  if (fuel) parts.push(`${fuel.label} heat`);
  if ((listing.garage_spaces ?? 0) > 0) {
    parts.push(listing.garage_spaces === 1 ? '1-car garage' : `${listing.garage_spaces}-car garage`);
  }
  return parts.join(' · ');
};

/* -------------------------------------------------------------------------- */
/* Reading a saved search back                                                 */
/* -------------------------------------------------------------------------- */

const num = (value: unknown, max: number): number | null => {
  const n = typeof value === 'string' && value.trim() ? Number(value.replace(/[$,\s]/g, '')) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : null;
};

const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | null =>
  typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null;

const listOf = <T extends string>(value: unknown, options: readonly T[]): T[] =>
  Array.isArray(value) ? [...new Set(value.flatMap((v) => (oneOf(v, options) ? [v as T] : [])))] : [];

/** A saved `criteria` column, or anything else, as a search. Never throws. */
export const criteriaFrom = (raw: unknown): FinderCriteria => {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const towns = Array.isArray(r.towns)
    ? [...new Set(r.towns.flatMap((t) => (typeof t === 'string' && t.trim() ? [t.trim().slice(0, 40)] : [])))].slice(0, 20)
    : [];
  return {
    kind: oneOf(r.kind, ['sale', 'rent'] as const) ?? 'sale',
    types: listOf(r.types, ['SF', 'CC', 'MF'] as const),
    towns,
    minPrice: num(r.minPrice, 100_000_000),
    maxPrice: num(r.maxPrice, 100_000_000),
    beds: num(r.beds, 20),
    baths: num(r.baths, 20),
    minSqft: num(r.minSqft, 100_000),
    maxSqft: num(r.maxSqft, 100_000),
    minYear: num(r.minYear, 2100),
    ac: oneOf(r.ac, ['any', 'central'] as const),
    heat: listOf(r.heat, ['gas', 'oil', 'electric', 'heatpump', 'propane'] as const),
    garage: r.garage === true,
    basement: r.basement === true,
    sort: oneOf(r.sort, ['price-desc', 'price-asc', 'newest'] as const) ?? 'price-desc',
  };
};

/** Nothing asked: the search would be every home for sale in the state. */
export const isBlankCriteria = (c: FinderCriteria): boolean =>
  JSON.stringify({ ...c, sort: 'price-desc' }) === JSON.stringify(BLANK_CRITERIA);

/* -------------------------------------------------------------------------- */
/* Saying it                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * "$850k", "$1.25M" — short, for one line. Under $10,000 (a rent) it is written
 * out: "$3,500/mo" rounded to "$4k/mo" would be a different apartment.
 */
export const shortMoney = (n: number): string =>
  n >= 1_000_000
    ? `$${(Math.round(n / 10_000) / 100).toString()}M`
    : n >= 10_000
      ? `$${Math.round(n / 1_000)}k`
      : `$${n.toLocaleString('en-US')}`;

const range = (min: number | null, max: number | null, show: (n: number) => string, unit = ''): string | null =>
  min !== null && max !== null
    ? `${show(min)}–${show(max)}${unit}`
    : min !== null
      ? `${show(min)}+${unit}`
      : max !== null
        ? `up to ${show(max)}${unit}`
        : null;

/**
 * The search in one line, for the client's row and the top of the results:
 * "Single family · Newton, Needham · $800k–$1.2M · 3+ bed · Central air · Gas heat".
 */
export const criteriaLine = (c: FinderCriteria): string => {
  const kind =
    c.kind === 'rent'
      ? 'For rent'
      : c.types.length === 0
        ? 'For sale'
        : SALE_TYPES.filter((t) => c.types.includes(t.value)).map((t) => t.label).join(' or ');
  const parts = [
    kind,
    c.towns.length > 0 ? c.towns.join(', ') : null,
    range(c.minPrice, c.maxPrice, shortMoney, c.kind === 'rent' ? '/mo' : ''),
    c.beds !== null ? `${c.beds}+ bed` : null,
    c.baths !== null ? `${c.baths}+ bath` : null,
    range(c.minSqft, c.maxSqft, (n) => n.toLocaleString('en-US'), ' sq ft'),
    c.minYear !== null ? `built ${c.minYear} or later` : null,
    c.kind === 'sale' && c.ac ? AC_CHOICES.find((a) => a.value === c.ac)?.label ?? null : null,
    c.heat.length > 0
      ? `${HEAT_CHOICES.filter((h) => c.heat.includes(h.value)).map((h) => h.label).join(' or ')} heat`
      : null,
    c.garage ? 'Garage' : null,
    c.basement ? 'Basement' : null,
  ];
  return parts.filter(Boolean).join(' · ');
};
