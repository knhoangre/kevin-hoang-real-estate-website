/**
 * Finding a Massachusetts town from the start of its name: "newto" is Newton,
 * "quin" is Quincy, "n and" is North Andover (Kevin, 2026-12-15). PURE, so
 * `node scripts/send-listings-check.ts` runs it.
 *
 * The towns are MLS PIN's own list (maTowns.ts, generated), spelled as the feed
 * spells them, so a town chosen here is a string `idx_listings.town` holds. A
 * search for "Newto" used to go to the database as typed and find nothing.
 *
 * How a name matches, best first:
 *   0  the whole name ("newton")
 *   1  the start of the name ("newto", "west s")
 *   2  the start of each word, in order ("n and", "spring" for West Springfield)
 *   3  a near miss, only when nothing matched above ("wellsley", "quincey")
 * Other names people use (Foxborough for Foxboro, Manchester-by-the-Sea, a
 * Boston neighbourhood) match the same way and lead to the town, saying which.
 * Within a tier, a town's own name comes before another name for one, then the
 * towns passed as `prefer` (Kevin's own), then A to Z: "w" offers Waltham,
 * Wellesley, Weston and Winchester before Wakefield, and West Roxbury after.
 */
import { MA_TOWNS } from './maTowns.ts';

/**
 * Names that are not MLS PIN's but that people type, and the town each one is.
 * Hand-kept. Only places wholly inside one town: Chestnut Hill is in three, so
 * it is not here.
 */
export const TOWN_ALIASES: Record<string, string> = {
  // MLS PIN shortens these; the towns' own names are the longer ones.
  Foxborough: 'Foxboro',
  Middleborough: 'Middleboro',
  'Manchester-by-the-Sea': 'Manchester',
  'New Marlborough': 'New Marlboro',
  'North Attleborough': 'North Attleboro',
  Attleborough: 'Attleboro',
  // …and the reverse: the short forms of names MLS PIN writes out.
  Boxboro: 'Boxborough',
  Marlboro: 'Marlborough',
  Northboro: 'Northborough',
  Southboro: 'Southborough',
  Westboro: 'Westborough',
  Tyngsboro: 'Tyngsborough',
  'Mt Washington': 'Mount Washington',
  // Boston is one town in the feed, from Back Bay to Mattapan.
  Allston: 'Boston',
  'Back Bay': 'Boston',
  'Beacon Hill': 'Boston',
  Brighton: 'Boston',
  Charlestown: 'Boston',
  Dorchester: 'Boston',
  'East Boston': 'Boston',
  Fenway: 'Boston',
  'Hyde Park': 'Boston',
  'Jamaica Plain': 'Boston',
  JP: 'Boston',
  Mattapan: 'Boston',
  'Mission Hill': 'Boston',
  'North End': 'Boston',
  Roslindale: 'Boston',
  Roxbury: 'Boston',
  'Seaport District': 'Boston',
  'South Boston': 'Boston',
  'South End': 'Boston',
  'West Roxbury': 'Boston',
};

export interface TownMatch {
  town: string;
  /** The other name that matched, when it was not the town's own. */
  via: string | null;
  tier: 0 | 1 | 2 | 3;
}

/** Lower case, accents and punctuation gone, one space between words. */
export const townKey = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

interface Entry {
  town: string;
  via: string | null;
  key: string;
  words: string[];
}

const ENTRIES: Entry[] = [
  ...MA_TOWNS.map((town) => ({ town, via: null })),
  ...Object.entries(TOWN_ALIASES).map(([via, town]) => ({ town, via })),
].map((e) => ({ ...e, key: townKey(e.via ?? e.town), words: townKey(e.via ?? e.town).split(' ') }));

const CANONICAL = new Map(MA_TOWNS.map((t) => [townKey(t), t]));

/** Each typed word starts a word of the name, in order, none used twice. */
const wordsStart = (typed: string[], words: string[]): boolean => {
  let at = 0;
  for (const t of typed) {
    while (at < words.length && !words[at].startsWith(t)) at += 1;
    if (at === words.length) return false;
    at += 1;
  }
  return true;
};

/** Edit distance, for near misses; small strings only. */
const distance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
};

/**
 * How far a typed text is from being the start of a name: the closest of the
 * name's beginnings a letter shorter, as long, and a letter longer.
 */
const nearness = (typed: string, key: string): number =>
  Math.min(
    ...[typed.length - 1, typed.length, typed.length + 1]
      .filter((n) => n > 0 && n <= key.length)
      .map((n) => distance(typed, key.slice(0, n)))
  );

const tierOf = (typed: string, words: string[], e: Entry): 0 | 1 | 2 | null =>
  e.key === typed ? 0 : e.key.startsWith(typed) ? 1 : wordsStart(words, e.words) ? 2 : null;

/**
 * The towns a typed text could mean, best first, at most `limit`. Each town
 * once, under the best way it matched.
 */
export const matchTowns = (
  text: string,
  { prefer = [], limit = 8, exclude = [] }: { prefer?: readonly string[]; limit?: number; exclude?: readonly string[] } = {}
): TownMatch[] => {
  const typed = townKey(text);
  if (!typed) return [];
  const words = typed.split(' ');
  const skip = new Set(exclude);
  const best = new Map<string, TownMatch & { near: number }>();
  const keep = (m: TownMatch & { near: number }) => {
    const had = best.get(m.town);
    // The town's own name beats another name for it, at the same tier.
    if (!had || m.tier < had.tier || (m.tier === had.tier && (m.near < had.near || (had.via && !m.via)))) {
      best.set(m.town, m);
    }
  };
  // A town already picked still counts as a match: "newt" with Newton chosen is
  // not a typo for New Bedford.
  let matched = false;
  for (const e of ENTRIES) {
    const tier = tierOf(typed, words, e);
    if (tier === null) continue;
    matched = true;
    if (!skip.has(e.town)) keep({ town: e.town, via: e.via, tier, near: 0 });
  }
  // Near misses only when nothing matched: a typo, not a second opinion.
  if (!matched && typed.length >= 4) {
    const allowed = typed.length >= 7 ? 2 : 1;
    for (const e of ENTRIES) {
      if (skip.has(e.town)) continue;
      const near = nearness(typed, e.key);
      if (near <= allowed) keep({ town: e.town, via: e.via, tier: 3, near });
    }
  }
  const preferred = new Set(prefer);
  return [...best.values()]
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        a.near - b.near ||
        Number(Boolean(a.via)) - Number(Boolean(b.via)) ||
        Number(preferred.has(b.town)) - Number(preferred.has(a.town)) ||
        a.town.localeCompare(b.town, 'en')
    )
    .slice(0, limit)
    .map(({ town, via, tier }) => ({ town, via, tier }));
};

/**
 * The one town a text means, or null: the name itself or another name for it,
 * or the start of exactly one town's name. "Newto" is Newton; "N" is nobody in
 * particular. For reading back a saved search and for a paste — never a guess
 * between two.
 */
export const resolveTown = (text: string): string | null => {
  const typed = townKey(text);
  if (!typed) return null;
  const own = CANONICAL.get(typed);
  if (own) return own;
  const exact = ENTRIES.find((e) => e.key === typed);
  if (exact) return exact.town;
  const towns = new Set(matchTowns(text, { limit: 400 }).filter((m) => m.tier <= 2).map((m) => m.town));
  return towns.size === 1 ? [...towns][0] : null;
};

/** Whether a string is a Massachusetts town as MLS PIN spells it. */
export const isMaTown = (name: string): boolean => CANONICAL.get(townKey(name)) === name;
