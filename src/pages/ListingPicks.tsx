import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Bus, Car, Loader2, MapPin, MessageSquare, Phone, Star, TrainFront, Utensils, X } from 'lucide-react';
import PageShell, { ShellSection } from '@/components/PageShell';
import ListingCard from '@/components/listing/ListingCard';
import IdxDisclosure from '@/components/IdxDisclosure';
import AddressAutocomplete from '@/components/admin/AddressAutocomplete';
import PicksMap, { type MapHome, type MapLayer, type MapNearby } from '@/components/picks/PicksMap';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useHydrated } from '@/hooks/useHydrated';
import { SITE, smsHref, telHref } from '@/lib/siteConfig';
import { pill } from '@/lib/pill';
import { formatPrice } from '@/lib/listings';
import type { IdxListing } from '@/lib/idxSearch';
import type { AddressSuggestion } from '@/lib/massgis';
import { locate } from '@/lib/aroundFetch';
import { formatMiles } from '@/lib/around';
import {
  MAX_LABEL,
  MAX_PLACES,
  busLine,
  busNearby,
  commuteUrls,
  diningLine,
  exitLine,
  goneLine,
  goneNotice,
  homeAddress,
  inPlaceBounds,
  milesTo,
  nearbyDining,
  nearestExits,
  nearestStations,
  pageHeading,
  placeName,
  sortByPlace,
  stationDots,
  stationLine,
  transitLines,
  type ClientPlace,
  type LatLon,
} from '@/lib/picks';
import {
  fetchBuses,
  fetchDining,
  fetchExits,
  fetchRailPlatforms,
  fetchTransitLines,
  homePoints,
  liveHomes,
  openPicks,
  savePlaces,
} from '@/lib/picksFetch';

/**
 * /picks?k=<key>: the homes Kevin sent a client, on one page, with a map.
 *
 * Kevin asked for it on 2026-12-09: one private link instead of a text with a
 * link per home, a map with the T, buses, restaurants and highways on it, and a
 * box where the client types where they need to get to and sees how far each
 * home is from it. Send listings makes the link (see the CLAUDE.md section).
 *
 * THE KEY IS READ ONLY ONCE HYDRATED. The page is prerendered once, with no
 * query string, and that document is what every link is served; the first
 * render is the loading state whatever the URL says, as on /market-email.
 *
 * WHAT IT SAYS ABOUT A HOME IS NAMES AND DISTANCES, by the booklet's rule:
 * stations, buses, restaurants, highway exits and the client's own places, and
 * never a school, a ranking or a word about who lives there. Distances are
 * straight-line and the page says so; the real drive and ride are Google Maps',
 * one press away.
 *
 * THE COMMUTE BUTTONS ARE BUTTONS, NOT LINKS. Their URLs hold the address the
 * client typed, usually their work, and GA4's outbound-click measurement records
 * the URL of every link to another site that is clicked. window.open is not a
 * link click, so the address goes to Google Maps and nowhere else.
 */

const SHARE_KEY = /^[A-Za-z0-9_-]{16}$/;

/** Kept for the whole visit: none of this changes while somebody reads the page. */
const FOR_THE_VISIT = { staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, retry: false } as const;

const DEFAULT_LAYERS: Record<MapLayer, boolean> = { transit: true, bus: true, dining: true, highways: true };

const LAYER_CHIPS: { id: MapLayer; label: string; swatch: string }[] = [
  { id: 'transit', label: 'Train & T', swatch: 'linear-gradient(90deg,#DA291C 0 33%,#00843D 33% 66%,#ED8B00 66%)' },
  { id: 'bus', label: 'Buses', swatch: '#ffc72c' },
  { id: 'dining', label: 'Restaurants', swatch: '#c2410c' },
  { id: 'highways', label: 'Highways', swatch: '#006b3f' },
];

const isPhoneWidth = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;

const openCommute = (url: string) => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

interface Row {
  n: number;
  mls: string;
  listing: IdxListing;
  point: LatLon | null;
}

/* -------------------------------------------------------------------------- */
/* "Where do you need to get to?"                                               */
/* -------------------------------------------------------------------------- */

const PlacesBox = ({
  places,
  onAdd,
  onRemove,
  saving,
  problem,
}: {
  places: ClientPlace[];
  onAdd: (place: ClientPlace) => void;
  onRemove: (index: number) => void;
  saving: boolean;
  problem: string | null;
}) => {
  const [label, setLabel] = useState('');
  const [street, setStreet] = useState('');
  const [finding, setFinding] = useState(false);
  const [notFound, setNotFound] = useState<string | null>(null);

  const choose = async (s: AddressSuggestion) => {
    setNotFound(null);
    setFinding(true);
    try {
      const cityLine = [s.town, [s.state, s.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const point = await locate(s.street, cityLine);
      if (!point || !inPlaceBounds(point)) {
        setNotFound('That address could not be found on the map. Try the street number and name.');
        return;
      }
      onAdd({
        label: label.trim().slice(0, MAX_LABEL),
        address: [s.street, cityLine].filter(Boolean).join(', '),
        lat: point.lat,
        lon: point.lon,
      });
      setLabel('');
      setStreet('');
    } catch {
      setNotFound('The address service did not answer. Try again in a moment.');
    } finally {
      setFinding(false);
    }
  };

  const full = places.length >= MAX_PLACES;

  return (
    <section aria-labelledby="places-heading" className="rounded-xl border border-gray-200 bg-bone p-4 sm:p-5">
      <h2 id="places-heading" className="text-lg font-semibold text-ink">
        Where do you need to get to?
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-600">
        Work, school, family: add an address and every home shows how far it is, with directions by car and
        by transit.
      </p>

      {places.length > 0 && (
        <ul className="mt-4 space-y-2">
          {places.map((place, i) => (
            <li
              key={`${place.lat},${place.lon},${i}`}
              className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2"
            >
              <Star className="mt-0.5 h-4 w-4 shrink-0 text-champagne-ink" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-semibold text-ink">{placeName(place)}</span>
                {place.label && <span className="block break-words text-gray-600">{place.address}</span>}
              </span>
              <button
                type="button"
                onClick={() => onRemove(i)}
                disabled={saving}
                className="rounded p-1 text-gray-500 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne-ink disabled:opacity-50"
                aria-label={`Remove ${placeName(place)}`}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {!full && (
        <div className="mt-4 grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <div className="space-y-1.5">
            <Label htmlFor="place-label">Call it</Label>
            <Input
              id="place-label"
              value={label}
              maxLength={MAX_LABEL}
              autoComplete="off"
              placeholder="Work"
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="place-street">Address</Label>
            <AddressAutocomplete
              id="place-street"
              value={street}
              onChange={(value) => {
                setStreet(value);
                setNotFound(null);
              }}
              onSelect={choose}
              placeholder="Start typing, e.g. 55 Fruit St, Boston"
            />
          </div>
        </div>
      )}

      {(finding || saving) && (
        <p className="mt-3 flex items-center gap-2 text-sm text-gray-600" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {finding ? 'Finding it on the map…' : 'Saving…'}
        </p>
      )}
      {(notFound || problem) && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {notFound ?? problem}
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-gray-500">
        Massachusetts addresses. Kevin will see the places you add here, so he can look for homes near them.
      </p>
    </section>
  );
};

/* -------------------------------------------------------------------------- */
/* What is near one home                                                       */
/* -------------------------------------------------------------------------- */

const Line = ({ icon: Icon, children }: { icon: typeof Bus; children: React.ReactNode }) => (
  <li className="flex items-start gap-2.5">
    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden />
    <span className="min-w-0">{children}</span>
  </li>
);

const Pending = ({ children }: { children: React.ReactNode }) => (
  <span className="text-gray-400">{children}</span>
);

const NearbyBlock = ({
  row,
  near,
  places,
  stationsReady,
  stationsFailed,
  platforms,
}: {
  row: Row;
  near: MapNearby & { busPending: boolean; diningPending: boolean; exitsPending: boolean };
  places: ClientPlace[];
  stationsReady: boolean;
  stationsFailed: boolean;
  platforms: Parameters<typeof nearestStations>[0];
}) => {
  const { point, listing } = row;
  if (!point) {
    return (
      <p className="mt-3 text-sm text-gray-500">
        Not on the map: this address could not be placed, so there are no distances for it.
      </p>
    );
  }

  const stations = stationsReady ? nearestStations(platforms, point) : [];
  const bus = busLine(near.bus ?? null);
  const dining = near.dining ? diningLine(near.dining, point) : null;
  const exits = (near.exits ?? []).slice(0, 2);
  const from = homeAddress(listing);

  return (
    <ul className="mt-3 space-y-2 text-sm text-gray-700">
      {places.map((place, i) => {
        const miles = milesTo(point, place);
        const urls = commuteUrls(from, place);
        return (
          <li key={`${place.lat},${place.lon},${i}`} className="rounded-lg bg-bone px-3 py-2.5">
            <span className="flex items-start gap-2.5">
              <Star className="mt-0.5 h-4 w-4 shrink-0 text-champagne-ink" aria-hidden />
              <span className="min-w-0">
                <span className="numeral font-semibold text-ink">{miles === null ? '' : formatMiles(miles)}</span>{' '}
                from {placeName(place)}
              </span>
            </span>
            <span className="mt-2 flex flex-wrap gap-2 pl-6">
              <button type="button" onClick={() => openCommute(urls.drive)} className={pill('outline', 'xs')}>
                <Car className="h-3.5 w-3.5" aria-hidden />
                Drive
              </button>
              <button type="button" onClick={() => openCommute(urls.transit)} className={pill('outline', 'xs')}>
                <TrainFront className="h-3.5 w-3.5" aria-hidden />
                Transit
              </button>
            </span>
          </li>
        );
      })}

      <Line icon={TrainFront}>
        {stations.length > 0 ? (
          stations.map((s) => (
            <span key={s.id} className="block">
              {stationLine(s)}
            </span>
          ))
        ) : stationsFailed ? (
          <Pending>The T&rsquo;s stations could not be loaded.</Pending>
        ) : (
          <Pending>Finding the nearest stations…</Pending>
        )}
      </Line>
      <Line icon={Bus}>
        {bus ?? (near.busPending ? <Pending>Checking the buses…</Pending> : 'No MBTA bus stop within about 0.4 mi')}
      </Line>
      <Line icon={Utensils}>
        {dining ??
          (near.diningPending ? <Pending>Finding restaurants…</Pending> : 'No restaurants found within about 0.6 mi')}
      </Line>
      <Line icon={Car}>
        {exits.length > 0 ? (
          exits.map((e) => (
            <span key={e.id} className="block">
              {exitLine(e)}
            </span>
          ))
        ) : near.exitsPending ? (
          <Pending>Finding the highways…</Pending>
        ) : (
          'No highway exit within 8 mi'
        )}
      </Line>
    </ul>
  );
};

/* -------------------------------------------------------------------------- */
/* The page                                                                    */
/* -------------------------------------------------------------------------- */

const ListingPicks = () => {
  const hydrated = useHydrated();
  const [params] = useSearchParams();
  const key = hydrated ? params.get('k') ?? '' : '';
  const wellFormed = SHARE_KEY.test(key);

  const page = useQuery({
    queryKey: ['picks', key],
    queryFn: () => openPicks(key),
    enabled: wellFormed,
    // Opening the page is counted, so it is asked once a visit, never on focus.
    ...FOR_THE_VISIT,
    retry: 1,
  });
  const picks = page.data ?? null;

  const numbers = useMemo(() => (picks?.homes ?? []).map((h) => h.mlsNumber), [picks]);
  const live = useQuery({
    queryKey: ['picks-live', numbers],
    queryFn: () => liveHomes(numbers),
    enabled: numbers.length > 0,
    ...FOR_THE_VISIT,
    retry: 1,
  });

  const listings = useMemo(
    () => numbers.flatMap((mls) => (live.data?.get(mls) ? [live.data.get(mls)!] : [])),
    [numbers, live.data]
  );
  const points = useQuery({
    queryKey: ['picks-points', listings.map((l) => l.mls_number)],
    queryFn: () => homePoints(listings),
    enabled: listings.length > 0,
    ...FOR_THE_VISIT,
  });

  const showing = picks !== null && listings.length > 0;
  const linesQuery = useQuery({
    queryKey: ['mbta-lines'],
    queryFn: async () => transitLines(await fetchTransitLines()),
    enabled: showing,
    ...FOR_THE_VISIT,
  });
  const platformsQuery = useQuery({
    queryKey: ['mbta-platforms'],
    queryFn: fetchRailPlatforms,
    enabled: showing,
    ...FOR_THE_VISIT,
  });

  const rows: Row[] = useMemo(
    () =>
      listings.map((listing) => ({
        n: numbers.indexOf(listing.mls_number) + 1,
        mls: listing.mls_number,
        listing,
        point: points.data?.get(listing.mls_number) ?? null,
      })),
    [listings, numbers, points.data]
  );
  const located = rows.filter((r): r is Row & { point: LatLon } => r.point !== null);

  const busQueries = useQueries({
    queries: located.map((r) => ({
      queryKey: ['picks-bus', r.point.lat, r.point.lon],
      queryFn: async () => {
        const { stops, routes } = await fetchBuses(r.point);
        return busNearby(stops, routes, r.point);
      },
      ...FOR_THE_VISIT,
    })),
  });
  const diningQueries = useQueries({
    queries: located.map((r) => ({
      queryKey: ['picks-dining', r.point.lat, r.point.lon],
      queryFn: async () => nearbyDining(await fetchDining(r.point), r.point),
      ...FOR_THE_VISIT,
    })),
  });
  const exitQueries = useQueries({
    queries: located.map((r) => ({
      queryKey: ['picks-exits', r.point.lat, r.point.lon],
      queryFn: async () => nearestExits(await fetchExits(r.point), r.point),
      ...FOR_THE_VISIT,
    })),
  });

  // The query arrays are new every render; what they hold is what matters.
  const nearbySignature = [
    located.map((r) => r.mls).join(','),
    ...[busQueries, diningQueries, exitQueries].map((qs) => qs.map((q) => q.dataUpdatedAt + q.status).join(',')),
  ].join('|');
  const nearby = useMemo(() => {
    const out: Record<string, MapNearby & { busPending: boolean; diningPending: boolean; exitsPending: boolean }> =
      {};
    located.forEach((r, i) => {
      out[r.mls] = {
        bus: busQueries[i]?.data ?? null,
        dining: diningQueries[i]?.data ?? null,
        exits: exitQueries[i]?.data ?? null,
        busPending: busQueries[i]?.isPending ?? false,
        diningPending: diningQueries[i]?.isPending ?? false,
        exitsPending: exitQueries[i]?.isPending ?? false,
      };
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearbySignature]);

  /* ---- The client's places ----------------------------------------------- */

  const [places, setPlaces] = useState<ClientPlace[]>([]);
  const [saving, setSaving] = useState(false);
  const [placeProblem, setPlaceProblem] = useState<string | null>(null);
  const seeded = useRef(false);
  useEffect(() => {
    if (picks && !seeded.current) {
      seeded.current = true;
      setPlaces(picks.places);
    }
  }, [picks]);

  const store = async (next: ClientPlace[]) => {
    const before = places;
    setPlaces(next);
    setSaving(true);
    setPlaceProblem(null);
    try {
      const kept = await savePlaces(key, next);
      if (kept) setPlaces(kept);
    } catch (err) {
      setPlaces(before);
      setPlaceProblem(err instanceof Error ? err.message : 'That could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const [sortBy, setSortBy] = useState<number | null>(null);
  useEffect(() => {
    if (sortBy !== null && sortBy >= places.length) setSortBy(null);
  }, [places, sortBy]);

  const ordered = sortBy === null || !places[sortBy] ? rows : sortByPlace(rows, places[sortBy]);

  /* ---- The map and the cards, together ----------------------------------- */

  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ mls: string } | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);

  const mapHomes: MapHome[] = useMemo(
    () =>
      rows.map((r) => ({
        mls: r.mls,
        n: r.n,
        point: r.point,
        label: `${[r.listing.address, r.listing.town].filter(Boolean).join(', ')} · ${formatPrice(r.listing.list_price)}${
          r.listing.prop_type === 'RN' ? '/mo' : ''
        }`,
      })),
    [rows]
  );
  const stations = useMemo(
    () => (platformsQuery.data ? stationDots(platformsQuery.data) : null),
    [platformsQuery.data]
  );

  const pickFromMap = (mls: string) => {
    setSelected(mls);
    document.getElementById(`home-${mls}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const showOnMap = (mls: string) => {
    setSelected(mls);
    setFocus({ mls });
    if (isPhoneWidth()) mapBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const gone = picks && live.isSuccess
    ? goneNotice(picks.homes.filter((h) => !live.data.has(h.mlsNumber)).map(goneLine))
    : null;

  /* ---- What to draw ------------------------------------------------------- */

  const state: 'loading' | 'invalid' | 'error' | 'ready' = !hydrated
    ? 'loading'
    : !wellFormed
    ? 'invalid'
    : page.isPending
    ? 'loading'
    : page.isError
    ? 'error'
    : picks === null
    ? 'invalid'
    : 'ready';

  const contact = (
    <div className="mt-6 flex flex-wrap gap-3">
      <a href={smsHref} className={pill('ink', 'sm', 'group')}>
        <MessageSquare className="h-4 w-4" aria-hidden />
        Text Kevin
      </a>
      <a href={telHref} className={pill('outline', 'sm', 'group')}>
        <Phone className="h-4 w-4" aria-hidden />
        {SITE.phone}
      </a>
    </div>
  );

  const body = () => {
    if (state === 'loading') {
      return (
        <div className="flex min-h-[30vh] items-center justify-center" role="status">
          <Loader2 className="h-7 w-7 animate-spin text-champagne-ink" aria-hidden />
          <span className="sr-only">Loading the homes…</span>
        </div>
      );
    }
    if (state === 'invalid') {
      return (
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <p className="text-xl font-semibold text-ink">This link isn&rsquo;t working.</p>
          <p className="mt-2 leading-relaxed text-gray-700">
            It may have been mistyped, or the list it pointed to was taken down. Text or call Kevin and he will send
            it again.
          </p>
          {contact}
        </div>
      );
    }
    if (state === 'error') {
      return (
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <p className="text-xl font-semibold text-ink">This page could not be loaded.</p>
          <p className="mt-2 leading-relaxed text-gray-700">Check your connection and try again.</p>
          <button type="button" onClick={() => page.refetch()} className={pill('ink', 'sm', 'group mt-6')}>
            Try again
          </button>
        </div>
      );
    }

    return (
      <>
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-8">
          {/* The map: on top on a phone, pinned beside the list on a laptop. */}
          <div className="lg:order-2">
            <div ref={mapBox} className="scroll-mt-24 lg:sticky lg:top-24">
              <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show on the map">
                {LAYER_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={layers[chip.id]}
                    onClick={() => setLayers((cur) => ({ ...cur, [chip.id]: !cur[chip.id] }))}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink ${
                      layers[chip.id]
                        ? 'border-ink-deep bg-ink-deep text-white'
                        : 'border-gray-300 bg-white text-gray-500 hover:border-gray-400'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                      style={{ background: chip.swatch, opacity: layers[chip.id] ? 1 : 0.45 }}
                      aria-hidden
                    />
                    {chip.label}
                  </button>
                ))}
              </div>
              <PicksMap
                homes={mapHomes}
                settled={points.isSuccess || points.isError}
                places={places}
                lines={linesQuery.data ?? null}
                stations={stations}
                nearby={nearby}
                layers={layers}
                selected={selected}
                focus={focus}
                onSelect={pickFromMap}
                className="h-[55vh] min-h-[320px] lg:h-[calc(100vh-10rem)]"
              />
              <p className="mt-2 text-xs leading-relaxed text-gray-500">
                The numbers match the homes. Distances are in a straight line; the Drive and Transit buttons open
                Google Maps for the real trip.
                {linesQuery.isError || platformsQuery.isError ? ' The T’s lines could not be loaded just now.' : ''}
              </p>
            </div>
          </div>

          <div className="mt-8 lg:order-1 lg:mt-0">
            <PlacesBox
              places={places}
              onAdd={(place) => store([...places, place].slice(0, MAX_PLACES))}
              onRemove={(i) => store(places.filter((_, j) => j !== i))}
              saving={saving}
              problem={placeProblem}
            />

            {places.length > 0 && rows.length > 1 && (
              <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Order the homes">
                <span className="text-sm text-gray-600">Order:</span>
                {[null, ...places.map((_, i) => i)].map((choice) => (
                  <button
                    key={choice ?? 'kevin'}
                    type="button"
                    aria-pressed={sortBy === choice}
                    onClick={() => setSortBy(choice)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink ${
                      sortBy === choice
                        ? 'border-ink-deep bg-ink-deep text-white'
                        : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    {choice === null ? 'Kevin’s order' : `Closest to ${placeName(places[choice])}`}
                  </button>
                ))}
              </div>
            )}

            {live.isPending ? (
              <ul className="mt-6 space-y-6" aria-hidden>
                {(picks?.homes ?? []).map((h) => (
                  <li key={h.mlsNumber} className="h-80 animate-pulse rounded-xl bg-gray-100" />
                ))}
              </ul>
            ) : rows.length === 0 ? (
              <div className="mt-6 rounded-xl border border-gray-200 bg-white p-6">
                <p className="font-semibold text-ink">None of these homes are listed any more.</p>
                <p className="mt-1 text-sm text-gray-700">Text Kevin and he will send you what is on the market now.</p>
              </div>
            ) : (
              <ol className="mt-6 space-y-8">
                {ordered.map((row) => (
                  <li
                    key={row.mls}
                    id={`home-${row.mls}`}
                    className={`scroll-mt-28 rounded-2xl p-2 transition-colors ${
                      selected === row.mls ? 'bg-champagne/15 ring-2 ring-champagne' : ''
                    }`}
                  >
                    <div className="relative">
                      <ListingCard listing={row.listing} />
                      {/* The pin's number, over the photo's free corner. A sibling of the
                          card's link, never inside it, like the card's own heart. */}
                      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/3]">
                        <span
                          className="numeral absolute bottom-3 left-3 flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink-deep bg-champagne text-sm font-bold text-ink-deep shadow"
                          aria-label={`Home ${row.n} on the map`}
                        >
                          {row.n}
                        </span>
                      </div>
                    </div>
                    <NearbyBlock
                      row={row}
                      near={
                        nearby[row.mls] ?? {
                          busPending: points.isPending,
                          diningPending: points.isPending,
                          exitsPending: points.isPending,
                        }
                      }
                      places={places}
                      stationsReady={platformsQuery.isSuccess}
                      stationsFailed={platformsQuery.isError}
                      platforms={platformsQuery.data ?? []}
                    />
                    {row.point && (
                      <button
                        type="button"
                        onClick={() => showOnMap(row.mls)}
                        className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-champagne-ink underline decoration-champagne underline-offset-4 hover:text-ink"
                      >
                        <MapPin className="h-4 w-4" aria-hidden />
                        Show on map
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}

            {gone && <p className="mt-6 text-sm text-gray-600">{gone}</p>}
          </div>
        </div>

        <div className="mt-12 space-y-2 border-t border-gray-200 pt-6 text-xs leading-relaxed text-gray-500">
          <p>
            Distances are straight-line from each home. Nearby places: stations and buses from the MBTA, highway
            exits from MassDOT through MassGIS, restaurants and cafés from OpenStreetMap, which anyone can edit and
            may be out of date. Map &copy; OpenStreetMap contributors.
          </p>
          <p>Kevin can see when this page was opened and the places you add.</p>
        </div>
        <IdxDisclosure className="mt-6" />
      </>
    );
  };

  return (
    <PageShell
      path="/picks"
      seo={{
        title: 'Homes picked for you',
        description: 'The homes Kevin Hoang picked for you, on one map with the T, buses, restaurants and highways.',
        noindex: true,
      }}
      eyebrow={`From Kevin Hoang, ${SITE.brokerage}`}
      h1={picks ? pageHeading(picks.names) : 'Homes picked for you'}
      lede={
        picks?.note ??
        'Every home on one map, with the T, buses, restaurants and highways nearby, and how far each is from where you need to be.'
      }
      heroSize="compact"
      width="wide"
      strip={false}
      actions={
        <>
          <a href={smsHref} className={pill('champagne', 'md', 'group')}>
            <MessageSquare className="h-4 w-4" aria-hidden />
            Text Kevin
          </a>
          <a href={telHref} className={pill('ghost', 'md', 'group')}>
            <Phone className="h-4 w-4" aria-hidden />
            {SITE.phone}
          </a>
        </>
      }
      cta={
        state === 'ready'
          ? {
              heading: 'Want to see any of these?',
              body: 'Text or call Kevin and he will set up the showings. If none of them is quite right, tell him what is missing and he will keep looking.',
            }
          : false
      }
    >
      <ShellSection width="wide" inner="" className="bg-white py-10 md:py-14">
        {body()}
      </ShellSection>
    </PageShell>
  );
};

export default ListingPicks;
