import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ExternalLink, Loader2, Plus, Search, X } from 'lucide-react';
import PicksMap, { type MapHome } from '@/components/picks/PicksMap';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { pill } from '@/lib/pill';
import { photoUrl, townsWithListings } from '@/lib/idxSearch';
import { formatBathsShort, formatPrice } from '@/lib/listings';
import { casedAddress, listingPath } from '@/lib/listingUrl';
import {
  AC_CHOICES,
  BLANK_CRITERIA,
  HEAT_CHOICES,
  SALE_TYPES,
  SORTS,
  criteriaFrom,
  criteriaLine,
  featureLine,
  isBlankCriteria,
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

const toCriteria = (f: Form): FinderCriteria => criteriaFrom({ ...f, ac: f.ac || null });

const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink';
const chipClass = (on: boolean) =>
  `${CHIP} ${on ? 'border-ink-deep bg-ink-deep text-white' : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'}`;

const toggle = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

const ListingFinder = ({ criteria, onSearched, onMessage, onAdd, onRemove, full }: Props) => {
  const [form, setForm] = useState<Form>(() => formOf(criteria));
  const [town, setTown] = useState('');
  // What was last searched: the results belong to it, not to the form being edited.
  const [asked, setAsked] = useState<FinderCriteria | null>(null);
  const [pages, setPages] = useState(1);
  const [results, setResults] = useState<FinderListing[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ mls: string } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // A different client's search arriving from the page (a message opened, a new
  // one started) replaces the form. Typing never comes back through here.
  const incoming = JSON.stringify(criteria);
  const seen = useRef(incoming);
  useEffect(() => {
    if (incoming === seen.current) return;
    seen.current = incoming;
    setForm(formOf(criteria));
    setAsked(null);
    setResults([]);
    setTotal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const towns = useQuery({
    queryKey: ['finder-towns'],
    queryFn: townsWithListings,
    staleTime: 60 * 60 * 1000,
  });
  const townNames = useMemo(() => (towns.data ?? []).map((t) => t.town).sort(), [towns.data]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const addTown = (name: string) => {
    const match = townNames.find((t) => t.toLowerCase() === name.trim().toLowerCase()) ?? name.trim();
    if (!match) return;
    setForm((f) => (f.towns.includes(match) ? f : { ...f, towns: [...f.towns, match].slice(0, 20) }));
    setTown('');
  };

  const run = async (c: FinderCriteria, page: number) => {
    setBusy(true);
    setProblem(null);
    try {
      const found = await findListings(c, page);
      setResults((cur) => (page === 0 ? found.listings : [...cur, ...found.listings]));
      if (found.total !== null) setTotal(found.total);
      else if (page === 0) setTotal(null);
    } catch (err) {
      console.error('Search failed:', err);
      setProblem('The search did not answer. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const search = (e?: React.FormEvent) => {
    e?.preventDefault();
    // A town still in the box counts, as if Add had been pressed.
    const withTown = town.trim() ? { ...form, towns: [...new Set([...form.towns, town.trim()])] } : form;
    if (withTown !== form) {
      setForm(withTown);
      setTown('');
    }
    const c = toCriteria(withTown);
    setAsked(c);
    setPages(1);
    setSelected(null);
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
  const unplaced = results.length > 0 && points.isSuccess ? mapHomes.filter((h) => !h.point).length : 0;

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <form onSubmit={search} className="space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap gap-2" role="group" aria-label="For sale or for rent">
          {(['sale', 'rent'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={form.kind === k} onClick={() => set('kind', k)} className={chipClass(form.kind === k)}>
              {k === 'sale' ? 'For sale' : 'For rent'}
            </button>
          ))}
          {!rent && <span className="mx-1 hidden w-px bg-gray-200 sm:block" aria-hidden />}
          {!rent &&
            SALE_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={form.types.includes(t.value)}
                onClick={() => set('types', toggle(form.types, t.value))}
                className={chipClass(form.types.includes(t.value))}
              >
                {t.label}
              </button>
            ))}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="finder-town">Towns</Label>
          <div className="flex gap-2">
            <Input
              id="finder-town"
              list="finder-town-list"
              autoComplete="off"
              placeholder={form.towns.length > 0 ? 'Add another town' : 'Every town, or type one: Newton'}
              value={town}
              onChange={(e) => setTown(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && town.trim()) {
                  e.preventDefault();
                  addTown(town);
                }
              }}
            />
            <button type="button" onClick={() => addTown(town)} disabled={!town.trim()} className={pill('outline', 'sm', 'shrink-0')}>
              <Plus className="h-4 w-4" aria-hidden />
              Add
            </button>
            <datalist id="finder-town-list">
              {townNames.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          {form.towns.length > 0 && (
            <ul className="flex flex-wrap gap-2 pt-1">
              {form.towns.map((t) => (
                <li key={t}>
                  <button
                    type="button"
                    onClick={() => set('towns', form.towns.filter((x) => x !== t))}
                    className="inline-flex items-center gap-1 rounded-full bg-bone px-3 py-1 text-xs font-semibold text-ink ring-1 ring-gray-200 hover:ring-gray-400"
                    aria-label={`Remove ${t}`}
                  >
                    {t}
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="finder-min">{rent ? 'Rent from' : 'Price from'}</Label>
            <Input id="finder-min" inputMode="numeric" autoComplete="off" placeholder="$" value={form.minPrice} onChange={(e) => set('minPrice', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-max">to</Label>
            <Input id="finder-max" inputMode="numeric" autoComplete="off" placeholder="$" value={form.maxPrice} onChange={(e) => set('maxPrice', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-beds">Bedrooms</Label>
            <NativeSelect id="finder-beds" value={form.beds} onChange={(e) => set('beds', e.target.value)}>
              <option value="">Any</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}+
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-baths">Full baths</Label>
            <NativeSelect id="finder-baths" value={form.baths} onChange={(e) => set('baths', e.target.value)}>
              <option value="">Any</option>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}+
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-minsqft">Sq ft from</Label>
            <Input id="finder-minsqft" inputMode="numeric" autoComplete="off" value={form.minSqft} onChange={(e) => set('minSqft', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-maxsqft">to</Label>
            <Input id="finder-maxsqft" inputMode="numeric" autoComplete="off" value={form.maxSqft} onChange={(e) => set('maxSqft', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-year">Built in or after</Label>
            <Input id="finder-year" inputMode="numeric" autoComplete="off" placeholder="1990" value={form.minYear} onChange={(e) => set('minYear', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="finder-ac">A/C</Label>
            <NativeSelect id="finder-ac" value={rent ? '' : form.ac} disabled={rent} onChange={(e) => set('ac', e.target.value)}>
              <option value="">{rent ? 'Not listed for rentals' : 'No preference'}</option>
              {AC_CHOICES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-ink" id="finder-heat">
            Heated by <span className="font-normal text-gray-500">(any of these)</span>
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="finder-heat">
            {HEAT_CHOICES.map((h) => (
              <button
                key={h.value}
                type="button"
                aria-pressed={form.heat.includes(h.value)}
                onClick={() => set('heat', toggle(form.heat, h.value))}
                className={chipClass(form.heat.includes(h.value))}
              >
                {h.label}
              </button>
            ))}
            <span className="mx-1 w-px bg-gray-200" aria-hidden />
            <button type="button" aria-pressed={form.garage} onClick={() => set('garage', !form.garage)} className={chipClass(form.garage)}>
              Garage
            </button>
            <button type="button" aria-pressed={form.basement} onClick={() => set('basement', !form.basement)} className={chipClass(form.basement)}>
              Basement
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5 sm:w-64">
            <Label htmlFor="finder-sort">Order</Label>
            <NativeSelect id="finder-sort" value={form.sort} onChange={(e) => set('sort', e.target.value as Form['sort'])}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setForm(formOf(BLANK_CRITERIA));
                setTown('');
              }}
              className={pill('outline', 'sm')}
            >
              Clear
            </button>
            <button type="submit" disabled={busy} className={pill('ink', 'sm', 'group')}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
              Search
            </button>
          </div>
        </div>
        {problem && (
          <p role="alert" className="text-sm text-red-700">
            {problem}
          </p>
        )}
      </form>

      {asked && (
        <div className="border-t border-gray-200 p-4 sm:p-6">
          <p className="numeral text-sm text-gray-700" role="status">
            {busy && results.length === 0
              ? 'Searching…'
              : total === 0 || (results.length === 0 && !busy)
                ? 'Nothing matches. Try a wider price range or fewer features.'
                : `${total !== null ? `${total.toLocaleString('en-US')} ${total === 1 ? 'home matches' : 'homes match'}` : `${results.length} homes`}${
                    total !== null && total > results.length ? `, ${results.length} shown` : ''
                  }`}
          </p>
          <p className="numeral mt-0.5 text-xs text-gray-500">
            {isBlankCriteria(asked) ? 'Every home for sale in Massachusetts.' : criteriaLine(asked)}
          </p>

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
