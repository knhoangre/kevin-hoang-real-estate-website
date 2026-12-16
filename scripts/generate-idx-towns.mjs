/**
 * Writes supabase/functions/_shared/idx-towns.ts — MLS PIN TOWN_NUM -> town name —
 * and src/lib/maTowns.ts, the Massachusetts towns alone, as MLS PIN spells them.
 *
 *   node scripts/generate-idx-towns.mjs
 *
 * The IDX feeds identify a town only by a numeric code, so without this table
 * every listing renders as "MA 02494" with no town name — on a site whose whole
 * search is organised by town.
 *
 * The Massachusetts list is what the search on Send listings offers (Kevin,
 * 2026-12-15: a town typed there had to be a real one). It is MLS PIN's own
 * spelling — Foxboro, Middleboro, Manchester — because those are the strings in
 * `idx_listings.town`, which idx-sync writes from the table above. "Other" and
 * "Out of Town" are MLS PIN's placeholders, not towns, and are left out.
 *
 * A file whose contents did not change is not rewritten, so a re-run that finds
 * nothing new leaves both files, and their "Last generated" dates, alone.
 *
 * NOT part of `npm run build`, the same discipline as sync-listings.mjs: the
 * output is committed so the build needs no network. Re-run it when MLS PIN
 * updates the reference table (it is dated on the IDX downloads page; the
 * current one is 1/26/2026).
 *
 * This endpoint needs NO authentication, unlike the listing feeds themselves —
 * the reference tables are public. That is why this is a plain build script
 * while the feed ingest has to be a credentialed server-side job.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SOURCE = 'https://h3o.mlspin.com/tools/idx/idxDownloads/towns.asp';
// A .ts module rather than .json: Deno needs an import assertion for JSON, and
// the Edge Function that consumes this is the only consumer. It lives under
// functions/_shared because the parser runs ONLY server-side — the app reads
// resolved town names out of the database and never touches the feed.
const OUT = 'supabase/functions/_shared/idx-towns.ts';
const MA_OUT = 'src/lib/maTowns.ts';
// MLS PIN's placeholders in its Massachusetts rows. Neither is a place.
const NOT_TOWNS = new Set(['Other', 'Out of Town']);
// Massachusetts has 351 cities and towns; MLS PIN adds Devens. Far fewer means a
// broken download, not a smaller state.
const MIN_MA_TOWNS = 340;

const res = await fetch(SOURCE);
if (!res.ok) {
  console.error(`idx-towns: HTTP ${res.status} from ${SOURCE}`);
  process.exit(1);
}

const text = await res.text();
const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');

// TOWN_NUM|LONG|COUNTY|STATE
const header = lines[0].split('|').map((h) => h.trim());
const numCol = header.indexOf('TOWN_NUM');
const nameCol = header.indexOf('LONG');
if (numCol === -1 || nameCol === -1) {
  console.error(`idx-towns: unexpected header ${lines[0]} — refusing to write`);
  process.exit(1);
}

const stateCol = header.indexOf('STATE');
if (stateCol === -1) {
  console.error(`idx-towns: no STATE column in ${lines[0]} — refusing to write`);
  process.exit(1);
}

const towns = {};
const massachusetts = new Set();
for (const line of lines.slice(1)) {
  const f = line.split('|');
  const num = (f[numCol] ?? '').trim();
  const name = (f[nameCol] ?? '').trim();
  if (num && name) towns[num] = name;
  if (name && (f[stateCol] ?? '').trim() === 'MA' && !NOT_TOWNS.has(name)) massachusetts.add(name);
}

if (Object.keys(towns).length === 0) {
  console.error('idx-towns: no towns parsed — refusing to write');
  process.exit(1);
}

// Sorted numerically so a re-run produces a stable diff rather than a reshuffle.
const sorted = Object.fromEntries(
  Object.entries(towns).sort(([a], [b]) => Number(a) - Number(b))
);

if (massachusetts.size < MIN_MA_TOWNS) {
  console.error(`idx-towns: only ${massachusetts.size} Massachusetts towns — refusing to write`);
  process.exit(1);
}

const stamp = `Last generated: ${new Date().toISOString().slice(0, 10)}`;

/** Writes `text` unless the file already says the same apart from its date. */
const writeIfChanged = (path, text) => {
  const undated = (t) => t.replace(/Last generated: \d{4}-\d{2}-\d{2}/, '');
  const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (before !== null && undated(before) === undated(text)) return false;
  writeFileSync(path, text);
  return true;
};

const wrote = writeIfChanged(
  OUT,
  `/**\n` +
    ` * GENERATED FILE — do not edit by hand.\n` +
    ` *\n` +
    ` * MLS PIN TOWN_NUM -> town name, from ${SOURCE}\n` +
    ` * (a public endpoint; the listing feeds themselves are not).\n` +
    ` *\n` +
    ` * Regenerate with: node scripts/generate-idx-towns.mjs\n` +
    ` * ${stamp}\n` +
    ` */\n\n` +
    `export const IDX_TOWNS: Record<string, string> = ${JSON.stringify(sorted, null, 2)};\n`
);
console.log(`idx-towns: ${wrote ? 'wrote' : 'unchanged'} ${OUT} — ${Object.keys(sorted).length} towns`);

const maNames = [...massachusetts].sort((a, b) => a.localeCompare(b, 'en'));
const wroteMa = writeIfChanged(
  MA_OUT,
  `/**\n` +
    ` * GENERATED FILE — do not edit by hand.\n` +
    ` *\n` +
    ` * Every Massachusetts town in MLS PIN's town table, spelled as MLS PIN spells\n` +
    ` * it (and so as idx_listings.town holds it), from ${SOURCE}.\n` +
    ` * Its placeholders "Other" and "Out of Town" are left out.\n` +
    ` *\n` +
    ` * Regenerate with: node scripts/generate-idx-towns.mjs\n` +
    ` * ${stamp}\n` +
    ` */\n\n` +
    `export const MA_TOWNS: readonly string[] = ${JSON.stringify(maNames, null, 2)};\n`
);
console.log(`idx-towns: ${wroteMa ? 'wrote' : 'unchanged'} ${MA_OUT} — ${maNames.length} towns`);
