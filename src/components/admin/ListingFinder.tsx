import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Building,
  Building2,
  Check,
  ChevronDown,
  ExternalLink,
  Home,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import PicksMap, { type MapHome } from '@/components/picks/PicksMap';
import TownPicker from '@/components/admin/TownPicker';
import { NativeSelect } from '@/components/ui/native-select';
import { pill, pillTab } from '@/lib/pill';
import { photoUrl } from '@/lib/idxSearch';
import { formatBathsShort, formatPrice } from '@/lib/listings';
import { casedAddress, listingPath } from '@/lib/listingUrl';
import { SITE } from '@/lib/siteConfig';
import { resolveTown } from '@/lib/townSearch';
import {
  AC_CHOICES,
  BLANK_CRITERIA,
  HEAT_CHOICES,
  SALE_TYPES,
  SORTS,
  STYLE_CHOICES,
  criteriaFrom,
  criteriaLine,
  featureLine,
  isBlankCriteria,
  parseAmount,
  type FinderCriteria,
  type HeatFuel,
  type SaleType,
} from '@/lib/listingFinder';
import { FINDER_PAGE, findListings, type FinderListing } from '@/lib/listingFinderFetch';
import { homePoints } from '@/lib/picksFetch';

/**
 * Send listings' search, with a map (Kevin, 2026-12-09): "sometimes my clients
 * want a single family, between a range of price, A/C, gas heating, sqft". Set
 * what the client wants, see every match in a list and on a map, and add the ones
 * worth sending. What he set is saved with the client's message (the page does
 * that through `onSearched`), so their search comes back next time.
 *
 * THE FORM WAS REBUILT ON 2026-12-15, when Kevin found it "very lacking": its
 * dropdowns had no styling at all (NativeSelect draws only the chevron, and the
 * finder passed it no classes, so they rendered as grey text with no border),
 * the towns were a browser datalist beside an Add button that let any text
 * through, and every control was a small chip or a bare box in one long grid.
 * Now it is labelled rows — where, kind of home, style, price, rooms, size,
 * features — with the town field of TownPicker, tiles for the kind of home,
 * the single-family styles under it, buttons in a track for counts and for A/C,
 * and amounts with their "$" and "sq ft" beside them. A search folds the form
 * to one line ("Change the search" opens it), so the results come up where the
 * button was rather than a screen below it.
 *
 * The map is the same Leaflet map as the client's page, on OpenStreetMap. Nothing
 * on it is Google's, so it costs nothing however often it is opened, and it is
 * not subject to Google's rule that Google's data be shown on Google's map.
 *
 * Not an AdminCard: that is overflow-hidden, and the town field's list would be
 * cut off at its edge.
 */

interface Props {
  criteria: FinderCriteria;
  /** Called with what was searched, so the page can keep it with the client. */
  onSearched: (criteria: FinderCriteria) => void;
  /** The homes on the message, by MLS number. */
  onMessage: Set<string>;
  onAdd: (listing: FinderListing) => void;
  onRemove: (mls: string) => void;
  /** The message already has as many homes as it can hold. */
  full: boolean;
}

/** The form's own state: what is typed, as typed. criteriaFrom() reads it. */
interface Form {
  kind: FinderCriteria['kind'];
  types: SaleType[];
  styles: string[];
  towns: string[];
  minPrice: string;
  maxPrice: string;
  beds: string;
  baths: string;
  minSqft: string;
  maxSqft: string;
  minYear: string;
  ac: string;
  heat: HeatFuel[];
  garage: boolean;
  basement: boolean;
  sort: FinderCriteria['sort'];
}

const asText = (n: number | null) => (n === null ? '' : n.toLocaleString('en-US'));

const formOf = (c: FinderCriteria): Form => ({
  kind: c.kind,
  types: c.types,
  styles: c.styles,
  towns: c.towns,
  minPrice: asText(c.minPrice),
  maxPrice: asText(c.maxPrice),
  beds: c.beds === null ? '' : String(c.beds),
  baths: c.baths === null ? '' : String(c.baths),
  minSqft: asText(c.minSqft),
  maxSqft: asText(c.maxSqft),
  minYear: c.minYear === null ? '' : String(c.minYear),
  ac: c.ac ?? '',
  heat: c.heat,
  garage: c.garage,
  basement: c.basement,
  sort: c.sort,
});

const toCriteria = (f: Form): FinderCriteria =>
  criteriaFrom({
    ...f,
    ac: f.ac || null,
    minPrice: parseAmount(f.minPrice, f.kind),
    maxPrice: parseAmount(f.maxPrice, f.kind),
  });

const toggle = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** Kevin's towns, offered first in the town list. */
const MY_TOWNS = SITE.areaServed.map((t) => t.name);

const TYPE_TILES: Record<SaleType, { icon: LucideIcon; note: string }> = {
  SF: { icon: Home, note: 'A house on its own lot' },
  CC: { icon: Building2, note: 'Townhouses too' },
  MF: { icon: Building, note: 'Two or more units' },
};

const COMMON_STYLES = STYLE_CHOICES.filter((s) => s.common);
const MORE_STYLES = STYLE_CHOICES.filter((s) => !s.common);

const BEDS = ['', '1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v ? `${v}+` : 'Any' }));
const BATHS = ['', '1', '2', '3', '4'].map((v) => ({ value: v, label: v ? `${v}+` : 'Any' }));
const COOLING = [{ value: '', label: 'No preference' }, ...[...AC_CHOICES].reverse()];

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink';
const FIELD =
  'numeral h-11 w-full rounded-lg border border-gray-300 bg-white text-base text-ink placeholder:text-gray-400 transition-colors focus:border-ink-deep focus:outline-none focus:ring-1 focus:ring-ink-deep md:text-sm';

/** One labelled row of the form: the label on the left on a wide screen, above on a phone. */
const Row = ({
  label,
  id,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  id: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <div className="grid gap-3 py-5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-6">
    {htmlFor ? (
      <label id={id} htmlFor={htmlFor} className="text-sm font-semibold text-ink sm:pt-3">
        {label}
      </label>
    ) : (
      <p id={id} className="text-sm font-semibold text-ink sm:pt-3">
        {label}
      </p>
    )}
    <div className="min-w-0">
      {children}
      {hint && <div className="mt-2 text-xs leading-relaxed text-gray-500">{hint}</div>}
    </div>
  </div>
);

/** A labelled control inside a row: "Bedrooms" over its buttons. */
const Field = ({ label, id, htmlFor, children }: { label: string; id: string; htmlFor?: string; children: React.ReactNode }) => (
  <div className="min-w-0">
    {htmlFor ? (
      <label id={id} htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-gray-500">
        {label}
      </label>
    ) : (
      <p id={id} className="mb-1.5 text-xs font-medium text-gray-500">
        {label}
      </p>
    )}
    {children}
  </div>
);

/**
 * One choice of several, as buttons in a track: Any, 1+, 2+ … The answer that
 * asks nothing ("Any", "No preference", the empty value) sits on a white thumb;
 * an answer that narrows the search is ink, so a glance down the form shows
 * what is being asked.
 */
const Segmented = ({
  value,
  options,
  onChange,
  labelledBy,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  labelledBy: string;
}) => (
  <div role="group" aria-labelledby={labelledBy} className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
    {options.map((o) => {
      const on = o.value === value;
      return (
        <button
          key={o.value || 'any'}
          type="button"
          aria-pressed={on}
          onClick={() => onChange(o.value)}
          className={`numeral min-h-[2.5rem] min-w-[2.75rem] rounded-lg px-3 text-sm font-semibold transition-colors ${FOCUS} ${
            on
              ? o.value
                ? 'bg-ink-deep text-white shadow-sm'
                : 'bg-white text-ink shadow-sm ring-1 ring-gray-200'
              : 'text-gray-600 hover:bg-white hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      );
    })}
  </div>
);

/** One of several that can be on together: a heat fuel, a style, a garage. */
const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={`inline-flex min-h-[2.5rem] items-center rounded-full border px-4 text-sm font-medium transition-colors ${FOCUS} ${
      on ? 'border-ink-deep bg-ink-deep text-white' : 'border-gray-300 bg-white text-gray-700 hover:border-ink-deep hover:text-ink'
    }`}
  >
    {children}
  </button>
);

/** A box with what its number is beside it: "$" before a price, "sq ft" after a size. */
const Amount = ({
  before,
  after,
  ...props
}: { before?: string; after?: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <div className="relative min-w-0 flex-1">
    {before && (
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500" aria-hidden>
        {before}
      </span>
    )}
    <input {...props} autoComplete="off" className={`${FIELD} ${before ? 'pl-7' : 'pl-3'} ${after ? 'pr-14' : 'pr-3'}`} />
    {after && (
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500" aria-hidden>
        {after}
      </span>
    )}
  </div>
);

const digits = (text: string, max: number) => text.replace(/[^\d,]/g, '').slice(0, max);

const ListingFinder = ({ criteria, onSearched, onMessage, onAdd, onRemove, full }: Props) => {
  const [form, setForm] = useState<Form>(() => formOf(criteria));
  const [townText, setTownText] = useState('');
  const [moreStyles, setMoreStyles] = useState(false);
  // What was last searched: the results belong to it, not to the form being edited.
  const [asked, setAsked] = useState<FinderCriteria | null>(null);
  // After a search the form folds to one line, so the results are where the button was.
  const [folded, setFolded] = useState(false);
  const [pages, setPages] = useState(1);
  const [results, setResults] = useState<FinderListing[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The last search failed: its empty list is not "nothing matches".
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ mls: string } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // A different client's search arriving from the page (a message opened, a new
  // one started) replaces the form. Typing never comes back through here.
  const incoming = JSON.stringify(criteria);
  const seen = useRef(incoming);
  useEffect(() => {
    if (incoming === seen.current) return;
    seen.current = incoming;
    setForm(formOf(criteria));
    setTownText('');
    setProblem(null);
    setAsked(null);
    setFolded(false);
    setResults([]);
    setTotal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  // Folding takes a screen of form away from where the reader was, and the
  // results then arrive under it. Put the section the finder is in (its heading
  // and the finder) under the navbar, in one step: otherwise the browser keeps
  // whatever was on screen (the footer, once the page got shorter) where it
  // was, and the results grow in above it.
  useEffect(() => {
    if (!folded) return;
    const root = rootRef.current;
    (root?.closest('section') ?? root)?.scrollIntoView({ block: 'start' });
  }, [folded]);

  // Any edit answers whatever the last refusal was about.
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setProblem(null);
    setForm((f) => ({ ...f, [key]: value }));
  };

  const run = async (c: FinderCriteria, page: number) => {
    setBusy(true);
    setProblem(null);
    setFailed(false);
    try {
      const found = await findListings(c, page);
      setResults((cur) => (page === 0 ? found.listings : [...cur, ...found.listings]));
      if (found.total !== null) setTotal(found.total);
      else if (page === 0) setTotal(null);
    } catch (err) {
      console.error('Search failed:', err);
      setProblem('The search did not answer. Try again in a moment.');
      setFailed(true);
      // The first page failing opens the form, where Find homes is, and takes
      // the last search's homes away: they are not what was just asked. A later
      // page failing says so beside "Show more", which is what to press again.
      if (page === 0) {
        setResults([]);
        setTotal(null);
        setFolded(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const search = (e?: React.FormEvent) => {
    e?.preventDefault();
    setProblem(null);
    let next = form;
    // A town still being typed counts, if it is one town.
    const typed = townText.trim();
    if (typed) {
      const town = resolveTown(typed);
      if (!town) {
        setProblem(`“${typed}” is not one Massachusetts town. Pick it from the list under the field, or clear it.`);
        return;
      }
      next = { ...form, towns: form.towns.includes(town) ? form.towns : [...form.towns, town].slice(0, 20) };
      setTownText('');
    }
    for (const [key, words] of [
      ['minPrice', 'lowest'],
      ['maxPrice', 'highest'],
    ] as const) {
      if (next[key].trim() && parseAmount(next[key], next.kind) === null) {
        setProblem(`The ${words} ${next.kind === 'rent' ? 'rent' : 'price'} is not an amount. Try 850k, 1.2m or 1,200,000.`);
        return;
      }
    }
    const c = toCriteria(next);
    // The form shows what was understood: amounts written out, low before high.
    setForm({ ...formOf(c), styles: next.styles });
    setAsked(c);
    setPages(1);
    setSelected(null);
    setFolded(true);
    void run(c, 0);
    // The page keeps the search and hands it straight back as `criteria`: that
    // is this search coming home, not another client's arriving, and must not
    // clear the results it is about to show.
    seen.current = JSON.stringify(c);
    onSearched(c);
  };

  const more = () => {
    if (!asked) return;
    setPages((n) => n + 1);
    void run(asked, pages);
  };

  const points = useQuery({
    queryKey: ['finder-points', results.map((r) => r.mls_number)],
    queryFn: () => homePoints(results, 25),
    enabled: results.length > 0,
    staleTime: Infinity,
  });

  const mapHomes: MapHome[] = useMemo(
    () =>
      results.map((r, i) => ({
        mls: r.mls_number,
        n: i + 1,
        point: points.data?.get(r.mls_number) ?? null,
        label: `${[r.address && casedAddress(r.address), r.town].filter(Boolean).join(', ')} · ${formatPrice(r.list_price)}${r.prop_type === 'RN' ? '/mo' : ''}`,
        tone: onMessage.has(r.mls_number) ? 'pick' : 'result',
      })),
    [results, points.data, onMessage]
  );

  const pickFromMap = (mls: string) => {
    setSelected(mls);
    listRef.current?.querySelector(`[data-mls="${mls}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const rent = form.kind === 'rent';
  const houses = !rent && form.types.includes('SF');
  const unplaced = results.length > 0 && points.isSuccess ? mapHomes.filter((h) => !h.point).length : 0;
  const blank = !townText.trim() && isBlankCriteria(toCriteria(form)) && form.styles.length === 0;
  const moreShown = moreStyles ? MORE_STYLES : MORE_STYLES.filter((s) => form.styles.includes(s.label));
  // Whole amounts as soon as the box is left: "850k" becomes 850,000, so what
  // the search will use is on screen before it runs.
  const settleAmount = (key: 'minPrice' | 'maxPrice') => {
    const n = parseAmount(form[key], form.kind);
    if (n !== null) set(key, n.toLocaleString('en-US'));
  };
  const settleSize = (key: 'minSqft' | 'maxSqft') => {
    const n = Number(form[key].replace(/,/g, ''));
    if (form[key].trim() && Number.isFinite(n)) set(key, Math.round(n).toLocaleString('en-US'));
  };

  return (
    <div ref={rootRef} className="scroll-mt-24 rounded-2xl border border-gray-200 bg-white shadow-sm">
      {folded && asked ? (
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gray-500">Their search</p>
            <p className="numeral mt-1 break-words text-sm font-medium text-ink">
              {isBlankCriteria(asked) ? 'Every home for sale in Massachusetts' : criteriaLine(asked)}
            </p>
          </div>
          <button type="button" onClick={() => setFolded(false)} className={pill('outline', 'xs', 'shrink-0 self-start sm:self-auto')}>
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            Change the search
          </button>
        </div>
      ) : (
        <form onSubmit={search} noValidate>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 sm:px-6">
            <div role="group" aria-label="For sale or for rent" className="inline-flex rounded-full bg-gray-100 p-1">
              {(['sale', 'rent'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={form.kind === k}
                  onClick={() => {
                    if (k === form.kind) return;
                    // A sale price is never a rent, nor the other way round.
                    setProblem(null);
                    setForm((f) => ({ ...f, kind: k, minPrice: '', maxPrice: '' }));
                  }}
                  className={pillTab(form.kind === k)}
                >
                  {k === 'sale' ? 'For sale' : 'For rent'}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={blank}
              onClick={() => {
                setForm(formOf(BLANK_CRITERIA));
                setTownText('');
                setProblem(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1.5 text-sm font-medium text-gray-500 hover:text-ink disabled:opacity-0 ${FOCUS}`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              Start over
            </button>
          </div>

          <div className="divide-y divide-gray-100 px-4 sm:px-6">
            <Row
              label="Where"
              id="finder-where"
              htmlFor="finder-town"
              hint={
                <span id="finder-town-hint">
                  {form.towns.length === 0 ? 'Leave it empty for all of Massachusetts. ' : ''}
                  Type the start of a town (“newt”, “n and”, “dorch”) and press Enter.
                </span>
              }
            >
              <TownPicker
                id="finder-town"
                towns={form.towns}
                onChange={(towns) => set('towns', towns)}
                text={townText}
                onText={(text) => {
                  setProblem(null);
                  setTownText(text);
                }}
                prefer={MY_TOWNS}
                describedBy="finder-town-hint"
              />
            </Row>

            {!rent && (
              <Row label="Kind of home" id="finder-kind" hint={form.types.length === 0 ? 'None picked is all three.' : undefined}>
                <div role="group" aria-labelledby="finder-kind" className="grid grid-cols-3 gap-2 sm:gap-3">
                  {SALE_TYPES.map((t) => {
                    const on = form.types.includes(t.value);
                    const { icon: Icon, note } = TYPE_TILES[t.value];
                    return (
                      <button
                        key={t.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set('types', toggle(form.types, t.value))}
                        className={`relative flex flex-col items-center gap-2 rounded-xl border px-2 py-3 text-center transition-colors sm:flex-row sm:gap-3 sm:px-3 sm:text-left ${FOCUS} ${
                          on ? 'border-ink-deep bg-bone ring-1 ring-ink-deep' : 'border-gray-200 bg-white hover:border-gray-400'
                        }`}
                      >
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                            on ? 'bg-ink-deep text-white' : 'bg-bone text-ink'
                          }`}
                        >
                          <Icon className="h-5 w-5" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold leading-tight text-ink">{t.label}</span>
                          <span className="mt-0.5 hidden text-xs text-gray-500 md:block">{note}</span>
                        </span>
                        {on && <Check className="absolute right-2 top-2 h-4 w-4 text-champagne-ink" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </Row>
            )}

            {houses && (
              <Row
                label="Style"
                id="finder-style"
                hint={
                  form.styles.length === 0 ? (
                    'Any style. A house listed as two styles (a Colonial that is also an Antique) matches either one.'
                  ) : (
                    <span>
                      {form.styles.length} picked, for the single families.{' '}
                      <button type="button" onClick={() => set('styles', [])} className="font-medium text-champagne-ink hover:underline">
                        Any style
                      </button>
                    </span>
                  )
                }
              >
                <div role="group" aria-labelledby="finder-style" className="flex flex-wrap gap-2">
                  {[...COMMON_STYLES, ...moreShown].map((s) => (
                    <Chip key={s.label} on={form.styles.includes(s.label)} onClick={() => set('styles', toggle(form.styles, s.label))}>
                      {s.name}
                    </Chip>
                  ))}
                  <button
                    type="button"
                    aria-expanded={moreStyles}
                    onClick={() => setMoreStyles((v) => !v)}
                    className={`inline-flex min-h-[2.5rem] items-center gap-1 rounded-full px-3 text-sm font-medium text-champagne-ink hover:underline ${FOCUS}`}
                  >
                    {moreStyles ? 'Fewer styles' : `${MORE_STYLES.length - moreShown.length} more styles`}
                    <ChevronDown className={`h-4 w-4 transition-transform ${moreStyles ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                </div>
              </Row>
            )}

            <Row
              label={rent ? 'Rent a month' : 'Price'}
              id="finder-price"
              htmlFor="finder-min"
              hint={rent ? 'Type 3,500 or 3.5k.' : '850k, 1.2m and 1,200,000 all work.'}
            >
              <div className="flex items-center gap-2 sm:max-w-md">
                <Amount
                  id="finder-min"
                  before="$"
                  inputMode="decimal"
                  placeholder="No minimum"
                  aria-label={rent ? 'Lowest rent' : 'Lowest price'}
                  value={form.minPrice}
                  onChange={(e) => set('minPrice', e.target.value)}
                  onBlur={() => settleAmount('minPrice')}
                />
                <span className="shrink-0 text-sm text-gray-400">to</span>
                <Amount
                  id="finder-max"
                  before="$"
                  inputMode="decimal"
                  placeholder="No maximum"
                  aria-label={rent ? 'Highest rent' : 'Highest price'}
                  value={form.maxPrice}
                  onChange={(e) => set('maxPrice', e.target.value)}
                  onBlur={() => settleAmount('maxPrice')}
                />
              </div>
            </Row>

            <Row label="Rooms" id="finder-rooms">
              <div className="flex flex-wrap gap-x-8 gap-y-4">
                <Field label="Bedrooms" id="finder-beds">
                  <Segmented value={form.beds} options={BEDS} onChange={(v) => set('beds', v)} labelledBy="finder-beds" />
                </Field>
                <Field label="Full bathrooms" id="finder-baths">
                  <Segmented value={form.baths} options={BATHS} onChange={(v) => set('baths', v)} labelledBy="finder-baths" />
                </Field>
              </div>
            </Row>

            <Row label="Size and age" id="finder-size">
              <div className="flex flex-wrap gap-x-8 gap-y-4">
                <Field label="Living area" id="finder-area" htmlFor="finder-minsqft">
                  <div className="flex items-center gap-2 sm:w-80">
                    <Amount
                      id="finder-minsqft"
                      after="sq ft"
                      inputMode="numeric"
                      placeholder="No min"
                      aria-label="Smallest living area"
                      value={form.minSqft}
                      onChange={(e) => set('minSqft', digits(e.target.value, 7))}
                      onBlur={() => settleSize('minSqft')}
                    />
                    <span className="shrink-0 text-sm text-gray-400">to</span>
                    <Amount
                      id="finder-maxsqft"
                      after="sq ft"
                      inputMode="numeric"
                      placeholder="No max"
                      aria-label="Largest living area"
                      value={form.maxSqft}
                      onChange={(e) => set('maxSqft', digits(e.target.value, 7))}
                      onBlur={() => settleSize('maxSqft')}
                    />
                  </div>
                </Field>
                <Field label="Built in or after" id="finder-built" htmlFor="finder-year">
                  <div className="w-36">
                    <Amount
                      id="finder-year"
                      inputMode="numeric"
                      placeholder="Any year"
                      value={form.minYear}
                      onChange={(e) => set('minYear', e.target.value.replace(/\D/g, '').slice(0, 4))}
                    />
                  </div>
                </Field>
              </div>
            </Row>

            <Row label="Features" id="finder-features">
              <div className="space-y-4">
                {!rent && (
                  <Field label="Air conditioning" id="finder-ac">
                    <Segmented value={form.ac} options={COOLING} onChange={(v) => set('ac', v)} labelledBy="finder-ac" />
                  </Field>
                )}
                <Field label="Heated by (any of these)" id="finder-heat">
                  <div role="group" aria-labelledby="finder-heat" className="flex flex-wrap gap-2">
                    {HEAT_CHOICES.map((h) => (
                      <Chip key={h.value} on={form.heat.includes(h.value)} onClick={() => set('heat', toggle(form.heat, h.value))}>
                        {h.label}
                      </Chip>
                    ))}
                  </div>
                </Field>
                <Field label="Must have" id="finder-must">
                  <div role="group" aria-labelledby="finder-must" className="flex flex-wrap gap-2">
                    <Chip on={form.garage} onClick={() => set('garage', !form.garage)}>
                      Garage
                    </Chip>
                    <Chip on={form.basement} onClick={() => set('basement', !form.basement)}>
                      Basement
                    </Chip>
                  </div>
                </Field>
                {rent && <p className="text-xs text-gray-500">MLS PIN records no A/C for rentals, so it is not asked here.</p>}
              </div>
            </Row>
          </div>

          {problem && (
            <p role="alert" className="mx-4 mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 sm:mx-6">
              {problem}
            </p>
          )}

          <div className="flex flex-col gap-3 rounded-b-2xl border-t border-gray-100 bg-bone/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-center gap-3">
              <label htmlFor="finder-sort" className="shrink-0 text-sm font-medium text-gray-600">
                Sort by
              </label>
              <NativeSelect
                id="finder-sort"
                value={form.sort}
                onChange={(e) => set('sort', e.target.value as Form['sort'])}
                wrapperClassName="flex-1 sm:w-56 sm:flex-none"
                className="h-10 w-full rounded-full border border-gray-300 bg-white pl-4 text-sm font-medium text-ink focus:border-ink-deep focus:outline-none focus:ring-1 focus:ring-ink-deep"
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <button type="submit" disabled={busy} className={pill('ink', 'md', 'group w-full sm:w-auto')}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
              Find homes
            </button>
          </div>
        </form>
      )}

      {asked && (
        // While the first page loads it holds a screen's height: the page would
        // otherwise be too short to put the finder's top under the navbar.
        <div className={`border-t border-gray-200 p-4 sm:p-6 ${busy && results.length === 0 ? 'min-h-[80vh]' : ''}`}>
          <p className="numeral text-base font-semibold text-ink" role="status">
            {busy && results.length === 0
              ? 'Searching…'
              : failed && results.length === 0
                ? 'No answer from the search. Press Find homes to try again.'
                : total === 0 || (results.length === 0 && !busy)
                ? 'Nothing matches. Try a wider price range, more towns or fewer features.'
                : `${total !== null ? `${total.toLocaleString('en-US')} ${total === 1 ? 'home matches' : 'homes match'}` : `${results.length} homes`}${
                    total !== null && total > results.length ? `, ${results.length} shown` : ''
                  }`}
          </p>
          {!folded && (
            <p className="numeral mt-0.5 text-xs text-gray-500">
              Found for: {isBlankCriteria(asked) ? 'every home for sale in Massachusetts' : criteriaLine(asked)}
            </p>
          )}

          {results.length > 0 && (
            <div className="mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
              <div className="lg:order-2">
                <div className="lg:sticky lg:top-24">
                  <PicksMap
                    homes={mapHomes}
                    settled={points.isSuccess || points.isError}
                    places={[]}
                    lines={null}
                    stations={null}
                    nearby={{}}
                    layers={{ transit: false, bus: false, dining: false, highways: false }}
                    selected={selected}
                    focus={focus}
                    onSelect={pickFromMap}
                    label="Map of the homes that match"
                    className="h-[45vh] min-h-[280px] lg:h-[calc(100vh-9rem)]"
                  />
                  <p className="mt-2 text-xs text-gray-500">
                    White pins match; gold ones are on this message already. Tap a pin for its row.
                    {points.isPending ? ' Placing the homes…' : unplaced > 0 ? ` ${unplaced} could not be placed on the map.` : ''}
                  </p>
                </div>
              </div>

              <ol ref={listRef} className="mt-4 divide-y divide-gray-100 lg:order-1 lg:mt-0">
                {results.map((r, i) => {
                  const added = onMessage.has(r.mls_number);
                  const features = featureLine(r);
                  return (
                    <li
                      key={r.mls_number}
                      data-mls={r.mls_number}
                      className={`flex scroll-mt-28 gap-3 py-3 ${selected === r.mls_number ? 'bg-champagne/15' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(r.mls_number);
                          setFocus({ mls: r.mls_number });
                        }}
                        className="relative h-16 w-20 shrink-0 overflow-hidden rounded-md bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne-ink"
                        aria-label={`Show ${r.address ?? 'this home'} on the map`}
                      >
                        {(r.photo_count ?? 0) > 0 && (
                          <img src={photoUrl(r.mls_number, 0, 'card')} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                        )}
                        <span
                          className={`numeral absolute left-1 top-1 flex h-6 min-w-[1.5rem] items-center justify-center rounded-full border border-ink-deep px-1 text-xs font-bold text-ink-deep ${
                            added ? 'bg-champagne' : 'bg-white'
                          }`}
                        >
                          {i + 1}
                        </span>
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="numeral text-sm font-semibold text-ink">
                          {formatPrice(r.list_price)}
                          {r.prop_type === 'RN' ? '/mo' : ''}
                        </p>
                        <p className="numeral break-words text-sm text-gray-700">
                          {[r.address && casedAddress(r.address), r.town].filter(Boolean).join(', ')}
                        </p>
                        <p className="numeral text-xs text-gray-500">
                          {[
                            r.bedrooms !== null ? `${r.bedrooms} bd` : null,
                            r.full_baths !== null ? `${formatBathsShort(r.full_baths, r.half_baths)} ba` : null,
                            r.living_area !== null ? `${r.living_area.toLocaleString('en-US')} sq ft` : null,
                            r.year_built ? `built ${r.year_built}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {features && <p className="numeral text-xs text-gray-500">{features}</p>}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                          {added ? (
                            <button
                              type="button"
                              onClick={() => onRemove(r.mls_number)}
                              className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-champagne-ink hover:underline"
                              aria-label={`Take ${r.address ?? 'this home'} off the message`}
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden />
                              On the message · Remove
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onAdd(r)}
                              disabled={full}
                              className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-ink hover:text-champagne-ink disabled:text-gray-400"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden />
                              {full ? 'Message is full' : 'Add to message'}
                            </button>
                          )}
                          <a
                            href={listingPath(r)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 py-1 text-xs font-medium text-champagne-ink hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                            View
                          </a>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {folded && problem && results.length > 0 && (
            <p role="alert" className="mt-4 text-sm text-red-800">
              {problem}
            </p>
          )}
          {total !== null && results.length < total && (
            <button type="button" onClick={more} disabled={busy} className={pill('outline', 'sm', 'mt-4')}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Show {Math.min(FINDER_PAGE, total - results.length)} more
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default ListingFinder;
