/**
 * Send listings' search: the asking, and nothing that decides. listingFinder.ts
 * turns a client's wishes into filters and is checked; this reads idx_listings
 * with them, the same public table /search reads.
 */
import { supabase } from '@/integrations/supabase/client';
import { AVAILABLE_STATUSES, CARD_COLUMNS, withRetry, type IdxListing } from '@/lib/idxSearch';
import { featureFilter, typesFor, type FinderCriteria } from '@/lib/listingFinder';

/** How many a page of results holds. A map of more than this is a cloud of pins. */
export const FINDER_PAGE = 50;

const COLUMNS = [...CARD_COLUMNS, 'first_seen_at', 'style', 'cooling', 'heating', 'garage_spaces', 'basement', 'year_built'].join(',');

export type FinderListing = IdxListing;

const filtered = (c: FinderCriteria, head: boolean) => {
  let q = supabase.from('idx_listings').select(head ? 'mls_number' : COLUMNS, head ? { count: 'exact', head: true } : undefined);
  // Massachusetts only, always: town names are not unique in the feed (Dover,
  // Concord, Belmont…), and Kevin is licensed here and nowhere else.
  q = q.eq('feed', 'active').eq('state', 'MA');
  if (c.kind === 'rent') {
    q = q.eq('prop_type', 'RN');
  } else {
    q = q.in('prop_type', typesFor(c)).in('status', AVAILABLE_STATUSES);
  }
  if (c.towns.length > 0) q = q.in('town', c.towns);
  if (c.minPrice !== null) q = q.gte('list_price', c.minPrice);
  if (c.maxPrice !== null) q = q.lte('list_price', c.maxPrice);
  if (c.beds !== null) q = q.gte('bedrooms', c.beds);
  if (c.baths !== null) q = q.gte('full_baths', c.baths);
  if (c.minSqft !== null) q = q.gte('living_area', c.minSqft);
  if (c.maxSqft !== null) q = q.lte('living_area', c.maxSqft);
  if (c.minYear !== null) q = q.gte('year_built', c.minYear);
  if (c.garage) q = q.gte('garage_spaces', 1);
  if (c.basement) q = q.eq('basement', true);
  const features = featureFilter(c);
  if (features.or) q = q.or(features.or);
  return q;
};

/**
 * One page of homes matching a search, and how many match in all. A search that
 * cannot match anything (A/C asked of a kind of home that never records it) is
 * answered without asking.
 */
export const findListings = async (
  c: FinderCriteria,
  page = 0
): Promise<{ listings: FinderListing[]; total: number | null }> => {
  if (featureFilter(c).impossible) return { listings: [], total: 0 };
  const ordered =
    c.sort === 'newest'
      ? filtered(c, false).order('first_seen_at', { ascending: false, nullsFirst: false })
      : filtered(c, false).order('list_price', { ascending: c.sort === 'price-asc', nullsFirst: false });
  const from = page * FINDER_PAGE;
  const [rows, count] = await Promise.all([
    withRetry(async () => {
      const { data, error } = await ordered.range(from, from + FINDER_PAGE - 1);
      if (error) throw error;
      return (data ?? []) as unknown as FinderListing[];
    }, 'Finder search'),
    // The total is a nicety: a failure leaves it unknown rather than failing the search.
    (async () => {
      const { count: n, error } = await filtered(c, true);
      return error ? null : n;
    })().catch(() => null),
  ]);
  return { listings: rows, total: count };
};
