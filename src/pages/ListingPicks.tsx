import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Bus, Car, Loader2, MapPin, MessageSquare, Phone, Route, Star, TrainFront, Utensils, X } from 'lucide-react';
import PageShell, { ShellSection } from '@/components/PageShell';
import ListingCard from '@/components/listing/ListingCard';
import IdxDisclosure from '@/components/IdxDisclosure';
import AddressAutocomplete from '@/components/admin/AddressAutocomplete';
import PicksMap, { type MapFocus, type MapHome, type MapLayer, type MapNearby } from '@/components/picks/PicksMap';
import GooglePicksMap from '@/components/picks/GooglePicksMap';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useHydrated } from '@/hooks/useHydrated';
import { SITE, smsHref, telHref } from '@/lib/siteConfig';
import { pill } from '@/lib/pill';
import { CARD_WORDS } from '@/lib/cardWords';
import type { IdxListing } from '@/lib/idxSearch';
import type { AddressSuggestion } from '@/lib/massgis';
import { locate } from '@/lib/aroundFetch';
import {
  MAX_LABEL,
  MAX_PLACES,
  busLine,
  busNearby,
  commuteUrls,
  decodePolyline,
  diningLine,
  exitLine,
  goneLine,
  goneNotice,
  homeAddress,
  inPlaceBounds,
  milesText,
  milesTo,
  NEAR,
  nearestExits,
  nearestStations,
  pageHeading,
  placeName,
  placeSignature,
  sortByPlace,
  sortByTrip,
  stationDots,
  stationLine,
  transitLines,
  tripLine,
  type ClientPlace,
  type Lang,
  type LatLon,
  type RoadRoute,
  type TripPair,
} from '@/lib/picks';
import {
  fetchBuses,
  fetchExits,
  fetchStoredDining,
  reserveGoogleMap,
  fetchRailPlatforms,
  fetchRoutes,
  fetchTransitLines,
  fetchTrips,
  GOOGLE_HOMES_MAX,
  homePoints,
  liveHomes,
  openPicks,
  savePlaces,
  type HomeAt,
} from '@/lib/picksFetch';
import { DINING_LOOK_MILES, diningOnMap, storedDining } from '@/lib/storedPlaces';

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
 * IT IS WRITTEN IN THE MESSAGE'S LANGUAGE, English or Vietnamese (Kevin,
 * 2026-12-09: "just in case they were Vietnamese"). The language comes with the
 * message, so the prerendered loading state is English and the page turns
 * Vietnamese when the message arrives. Every word is in COPY below.
 *
 * TWO MAPS. With a Google key in SITE.googleMapsKey the map is Google's, which
 * already shows restaurants, the T and every highway, and the page adds real
 * rush-hour drive and transit times to each of the client's places (Kevin chose
 * Google, capped at its free allowance, the same day: a straight line "is not
 * good enough"). Google's terms allow those times only beside a Google map, so
 * they are asked for only while it is on the page, and if it fails the page
 * goes back to the OpenStreetMap map and straight-line miles. Without a key,
 * that is all it ever shows.
 *
 * THE ROAD MILES AND ROUTES ARE OUR OWN, on either map (Kevin, 2026-12-10: a
 * straight line "is not great", and keep the data). listing-page works them out
 * on OpenStreetMap's roads, stored on the site by scripts/sync-roads.py, and
 * keeps them in listing_send_routes. No time is shown from them: there is no
 * traffic in them, and Kevin chose Google's buttons over a time without traffic.
 *
 * THE RESTAURANTS ARE OUR OWN, on either map: Overture's open places data,
 * stored on the site by scripts/sync-places.py (storedPlaces.ts says why).
 * Google's terms forbid keeping what it returns, and Kevin asked on 2026-12-09
 * for a map that does not depend on it.
 *
 * WHAT IT SAYS ABOUT A HOME IS NAMES, COUNTS AND DISTANCES, by the booklet's
 * rule: stations, buses, restaurants, highway exits and the client's own places,
 * and never a school, a ranking or a word about who lives there.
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

const SWATCHES: Record<MapLayer, string> = {
  transit: 'linear-gradient(90deg,#DA291C 0 33%,#00843D 33% 66%,#ED8B00 66%)',
  bus: '#ffc72c',
  dining: '#c2410c',
  highways: '#006b3f',
};

const isPhoneWidth = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;

const openCommute = (url: string) => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

/* -------------------------------------------------------------------------- */
/* Every word on the page                                                      */
/* -------------------------------------------------------------------------- */

interface PageCopy {
  seoTitle: string;
  seoDescription: string;
  eyebrow: string;
  h1: string;
  lede: string;
  textKevin: string;
  cta: { heading: string; body: string; button: string; to: string };
  loading: string;
  invalidTitle: string;
  invalidBody: string;
  errorTitle: string;
  errorBody: string;
  tryAgain: string;
  places: {
    heading: string;
    intro: string;
    callIt: string;
    callItExample: string;
    address: string;
    addressExample: string;
    finding: string;
    saving: string;
    notFound: string;
    noAnswer: string;
    couldNotSave: string;
    remove: (name: string) => string;
    note: string;
  };
  layersLabel: string;
  layers: Record<MapLayer, string>;
  googleDining: string;
  mapLabel: string;
  orderLabel: string;
  order: string;
  kevinsOrder: string;
  closestTo: (name: string) => string;
  noneListed: string;
  noneListedBody: string;
  homeOnMap: (n: number) => string;
  showOnMap: string;
  notOnMap: string;
  fromPlace: (miles: ReactNode, name: string) => ReactNode;
  /** "9.4 mi by road from Work": our own road miles. */
  fromPlaceByRoad: (miles: ReactNode, name: string) => ReactNode;
  straightLine: string;
  timing: string;
  routing: string;
  drive: string;
  transit: string;
  /** The button that draws a home's route to a place on the map. */
  route: string;
  routeTo: (name: string) => string;
  stationsFailed: string;
  findingStations: string;
  checkingBuses: string;
  noBus: string;
  findingDining: string;
  noDining: string;
  diningFailed: string;
  findingHighways: string;
  noHighway: string;
  mapNote: string;
  mapNoteGoogle: (departAt: string | null) => string;
  linesFailed: string;
  sources: string;
  /** Under the Google map. */
  sourcesGoogle: string;
  kevinSees: string;
}

/** "Monday, December 14" in Boston, for the line that says when the times are for. */
const departDay = (iso: string | null, lang: Lang): string | null => {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Intl.DateTimeFormat(lang === 'vi' ? 'vi-VN' : 'en-US', {
    weekday: 'long',
    month: lang === 'vi' ? 'numeric' : 'long',
    day: 'numeric',
    timeZone: 'America/New_York',
  }).format(at);
};

const COPY: Record<Lang, PageCopy> = {
  en: {
    seoTitle: 'Homes picked for you',
    seoDescription: 'The homes Kevin Hoang picked for you, on one map with the T, buses, restaurants and highways.',
    eyebrow: `From Kevin Hoang, ${SITE.brokerage}`,
    h1: 'Homes picked for you',
    lede: 'Every home on one map, with the T, buses, restaurants and highways nearby, and how far each is from where you need to be.',
    textKevin: 'Text Kevin',
    cta: {
      heading: 'Want to see any of these?',
      body: 'Text or call Kevin and he will set up the showings. If none of them is quite right, tell him what is missing and he will keep looking.',
      button: 'Send a message',
      to: '/contact',
    },
    loading: 'Loading the homes…',
    invalidTitle: 'This link isn’t working.',
    invalidBody:
      'It may have been mistyped, or the list it pointed to was taken down. Text or call Kevin and he will send it again.',
    errorTitle: 'This page could not be loaded.',
    errorBody: 'Check your connection and try again.',
    tryAgain: 'Try again',
    places: {
      heading: 'Where do you need to get to?',
      intro:
        'Work, school, family: add an address and every home shows how far it is, with directions by car and by transit.',
      callIt: 'Call it',
      callItExample: 'Work',
      address: 'Address',
      addressExample: 'Start typing, e.g. 55 Fruit St, Boston',
      finding: 'Finding it on the map…',
      saving: 'Saving…',
      notFound: 'That address could not be found on the map. Try the street number and name.',
      noAnswer: 'The address service did not answer. Try again in a moment.',
      couldNotSave: 'That could not be saved. Try again.',
      remove: (name) => `Remove ${name}`,
      note: 'Massachusetts addresses. Kevin will see the places you add here, so he can look for homes near them.',
    },
    layersLabel: 'Show on the map',
    layers: { transit: 'Train & T', bus: 'Buses', dining: 'Restaurants', highways: 'Highways' },
    googleDining: 'Restaurants & shops',
    mapLabel: 'Map of the homes, with transit, restaurants and highways nearby',
    orderLabel: 'Order the homes',
    order: 'Order:',
    kevinsOrder: 'Kevin’s order',
    closestTo: (name) => `Closest to ${name}`,
    noneListed: 'None of these homes are listed any more.',
    noneListedBody: 'Text Kevin and he will send you what is on the market now.',
    homeOnMap: (n) => `Home ${n} on the map`,
    showOnMap: 'Show on map',
    notOnMap: 'Not on the map: this address could not be placed, so there are no distances for it.',
    fromPlace: (miles, name) => (
      <>
        {miles} from {name}
      </>
    ),
    fromPlaceByRoad: (miles, name) => (
      <>
        {miles} by road from {name}
      </>
    ),
    straightLine: 'in a straight line',
    timing: 'Working out the drive and the T…',
    routing: 'Working out the road distance…',
    drive: 'Drive',
    transit: 'Transit',
    route: 'Route',
    routeTo: (name) => `Show the route to ${name} on the map`,
    stationsFailed: 'The T’s stations could not be loaded.',
    findingStations: 'Finding the nearest stations…',
    checkingBuses: 'Checking the buses…',
    noBus: 'No MBTA bus stop within about 0.4 mi',
    findingDining: 'Finding restaurants…',
    noDining: 'No restaurant or café within a mile',
    diningFailed: 'Restaurants could not be loaded just now.',
    findingHighways: 'Finding the highways…',
    noHighway: 'No highway exit within 8 mi',
    mapNote:
      'The numbers match the homes. Distances are by road, without traffic; the Drive and Transit buttons open Google Maps for the time the trip takes.',
    mapNoteGoogle: (departAt) =>
      `The numbers match the homes. Drive and transit times are for leaving at 8 AM${
        departAt ? ` on ${departAt}` : ' on a weekday'
      }, with the usual traffic and the T’s timetable.`,
    linesFailed: ' The T’s lines could not be loaded just now.',
    sources:
      'Road distances and routes are worked out by this site on OpenStreetMap’s roads (© OpenStreetMap contributors, through the Overture Maps Foundation), without traffic; Drive and Transit open Google Maps for the time a trip takes, and a distance marked “in a straight line” is one the roads could not give. Nearby places: stations and buses from the MBTA, highway exits from MassDOT through MassGIS, restaurants and cafés from the Overture Maps Foundation’s open places data (Meta, Microsoft, Foursquare and others), updated monthly, so a new opening may be missing or a recent closing still listed. Map © OpenStreetMap contributors.',
    sourcesGoogle:
      'Map and travel times from Google. Road distances and routes are worked out by this site on OpenStreetMap’s roads (© OpenStreetMap contributors, through the Overture Maps Foundation). Restaurants and cafés from the Overture Maps Foundation’s open places data, updated monthly; stations and buses from the MBTA, highway exits from MassDOT through MassGIS.',
    kevinSees: 'Kevin can see when this page was opened and the places you add.',
  },
  vi: {
    seoTitle: 'Những căn nhà chọn cho anh/chị',
    seoDescription:
      'Những căn nhà Kevin Hoang chọn cho anh/chị, trên một bản đồ với tàu điện T, xe buýt, nhà hàng và xa lộ.',
    eyebrow: `Từ Kevin Hoang, ${SITE.brokerage}`,
    h1: 'Những căn nhà chọn cho anh/chị',
    lede: 'Tất cả các căn nhà trên một bản đồ, với tàu điện T, xe buýt, nhà hàng và xa lộ gần đó, và mỗi căn cách nơi anh/chị cần đến bao xa.',
    textKevin: 'Nhắn tin cho Kevin',
    cta: {
      heading: 'Anh/chị muốn đi xem căn nào?',
      body: 'Nhắn tin hoặc gọi Kevin để hẹn đi xem nhà. Nếu chưa có căn nào thật vừa ý, cứ cho Kevin biết còn thiếu gì, Kevin sẽ tiếp tục tìm.',
      button: 'Gửi tin nhắn',
      to: '/vi/lien-he',
    },
    loading: 'Đang tải các căn nhà…',
    invalidTitle: 'Đường link này không dùng được.',
    invalidBody:
      'Có thể link bị gõ sai, hoặc danh sách đã được gỡ xuống. Anh/chị nhắn tin hoặc gọi Kevin để Kevin gửi lại nhé.',
    errorTitle: 'Không tải được trang này.',
    errorBody: 'Anh/chị kiểm tra kết nối mạng rồi thử lại nhé.',
    tryAgain: 'Thử lại',
    places: {
      heading: 'Anh/chị cần đi đến đâu?',
      intro:
        'Chỗ làm, trường học, nhà người thân: thêm một địa chỉ, mỗi căn nhà sẽ cho biết cách đó bao xa, kèm chỉ đường bằng xe hơi và bằng tàu/xe buýt.',
      callIt: 'Tên gọi',
      callItExample: 'Chỗ làm',
      address: 'Địa chỉ',
      addressExample: 'Gõ địa chỉ, ví dụ 55 Fruit St, Boston',
      finding: 'Đang tìm trên bản đồ…',
      saving: 'Đang lưu…',
      notFound: 'Không tìm thấy địa chỉ này trên bản đồ. Anh/chị thử gõ số nhà và tên đường.',
      noAnswer: 'Dịch vụ địa chỉ chưa trả lời. Anh/chị thử lại sau ít phút nhé.',
      couldNotSave: 'Chưa lưu được. Anh/chị thử lại nhé.',
      remove: (name) => `Xoá ${name}`,
      note: 'Địa chỉ ở Massachusetts. Kevin sẽ thấy những nơi anh/chị thêm vào đây, để tìm nhà gần những nơi đó.',
    },
    layersLabel: 'Hiện trên bản đồ',
    layers: { transit: 'Tàu điện T', bus: 'Xe buýt', dining: 'Nhà hàng', highways: 'Xa lộ' },
    googleDining: 'Nhà hàng & cửa tiệm',
    mapLabel: 'Bản đồ các căn nhà, với tàu xe, nhà hàng và xa lộ gần đó',
    orderLabel: 'Sắp xếp các căn nhà',
    order: 'Sắp xếp:',
    kevinsOrder: 'Theo thứ tự của Kevin',
    closestTo: (name) => `Gần ${name} nhất`,
    noneListed: 'Những căn nhà này đều không còn rao nữa.',
    noneListedBody: 'Anh/chị nhắn tin cho Kevin, Kevin sẽ gửi những căn đang rao bây giờ.',
    homeOnMap: (n) => `Căn số ${n} trên bản đồ`,
    showOnMap: 'Xem trên bản đồ',
    notOnMap: 'Không có trên bản đồ: không xác định được vị trí của địa chỉ này, nên không tính được khoảng cách.',
    fromPlace: (miles, name) => (
      <>
        Cách {name} {miles}
      </>
    ),
    fromPlaceByRoad: (miles, name) => (
      <>
        Cách {name} {miles} theo đường lái xe
      </>
    ),
    straightLine: 'theo đường chim bay',
    timing: 'Đang tính thời gian lái xe và đi tàu/xe buýt…',
    routing: 'Đang tính quãng đường lái xe…',
    drive: 'Lái xe',
    transit: 'Tàu/xe buýt',
    route: 'Lộ trình',
    routeTo: (name) => `Xem lộ trình đến ${name} trên bản đồ`,
    stationsFailed: 'Không tải được các trạm tàu T.',
    findingStations: 'Đang tìm các trạm gần nhất…',
    checkingBuses: 'Đang kiểm tra xe buýt…',
    noBus: 'Không có trạm xe buýt MBTA trong vòng khoảng 0.4 dặm',
    findingDining: 'Đang tìm nhà hàng…',
    noDining: 'Không có nhà hàng hay quán cà phê trong vòng 1 dặm',
    diningFailed: 'Hiện chưa tải được nhà hàng.',
    findingHighways: 'Đang tìm xa lộ…',
    noHighway: 'Không có lối ra xa lộ trong vòng 8 dặm',
    mapNote:
      'Các con số trùng với số của từng căn nhà. Khoảng cách tính theo đường lái xe, chưa tính kẹt xe; nút Lái xe và Tàu/xe buýt mở Google Maps để xem chuyến đi mất bao lâu.',
    mapNoteGoogle: (departAt) =>
      `Các con số trùng với số của từng căn nhà. Thời gian lái xe và đi tàu/xe buýt tính cho lúc khởi hành 8 giờ sáng${
        departAt ? ` ${departAt}` : ' một ngày trong tuần'
      }, với giao thông thường lệ và lịch chạy của tàu T.`,
    linesFailed: ' Hiện chưa tải được các tuyến tàu T.',
    sources:
      'Quãng đường và lộ trình lái xe do trang này tính trên dữ liệu đường sá của OpenStreetMap (© OpenStreetMap contributors, qua Overture Maps Foundation), chưa tính kẹt xe; nút Lái xe và Tàu/xe buýt mở Google Maps để xem chuyến đi mất bao lâu, và khoảng cách ghi “theo đường chim bay” là khi không tính được theo đường sá. Các địa điểm gần đó: trạm tàu và xe buýt theo MBTA, lối ra xa lộ theo MassDOT qua MassGIS, nhà hàng và quán cà phê theo dữ liệu địa điểm mở của Overture Maps Foundation (Meta, Microsoft, Foursquare và các nguồn khác), cập nhật hằng tháng, nên có thể thiếu quán mới mở hoặc còn quán vừa đóng cửa. Bản đồ © OpenStreetMap contributors.',
    sourcesGoogle:
      'Bản đồ và thời gian đi lại theo Google. Quãng đường và lộ trình lái xe do trang này tính trên dữ liệu đường sá của OpenStreetMap (© OpenStreetMap contributors, qua Overture Maps Foundation). Nhà hàng và quán cà phê theo dữ liệu địa điểm mở của Overture Maps Foundation, cập nhật hằng tháng; trạm tàu và xe buýt theo MBTA, lối ra xa lộ theo MassDOT qua MassGIS.',
    kevinSees: 'Kevin có thể thấy trang này được mở lúc nào và những nơi anh/chị thêm vào.',
  },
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
  copy,
  places,
  onAdd,
  onRemove,
  saving,
  problem,
}: {
  copy: PageCopy['places'];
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
        setNotFound(copy.notFound);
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
      setNotFound(copy.noAnswer);
    } finally {
      setFinding(false);
    }
  };

  const full = places.length >= MAX_PLACES;

  return (
    <section aria-labelledby="places-heading" className="rounded-xl border border-gray-200 bg-bone p-4 sm:p-5">
      <h2 id="places-heading" className="text-lg font-semibold text-ink">
        {copy.heading}
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-600">{copy.intro}</p>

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
                aria-label={copy.remove(placeName(place))}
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
            <Label htmlFor="place-label">{copy.callIt}</Label>
            <Input
              id="place-label"
              value={label}
              maxLength={MAX_LABEL}
              autoComplete="off"
              placeholder={copy.callItExample}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="place-street">{copy.address}</Label>
            <AddressAutocomplete
              id="place-street"
              value={street}
              onChange={(value) => {
                setStreet(value);
                setNotFound(null);
              }}
              onSelect={choose}
              placeholder={copy.addressExample}
            />
          </div>
        </div>
      )}

      {(finding || saving) && (
        <p className="mt-3 flex items-center gap-2 text-sm text-gray-600" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {finding ? copy.finding : copy.saving}
        </p>
      )}
      {(notFound || problem) && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {notFound ?? problem}
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-gray-500">{copy.note}</p>
    </section>
  );
};

/* -------------------------------------------------------------------------- */
/* What is near one home                                                       */
/* -------------------------------------------------------------------------- */

const Line = ({ icon: Icon, children }: { icon: typeof Bus; children: ReactNode }) => (
  <li className="flex items-start gap-2.5">
    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden />
    <span className="min-w-0">{children}</span>
  </li>
);

const Pending = ({ children }: { children: ReactNode }) => <span className="text-gray-400">{children}</span>;

interface Near extends MapNearby {
  busPending: boolean;
  diningPending: boolean;
  diningFailed?: boolean;
  exitsPending: boolean;
}

const NearbyBlock = ({
  lang,
  copy,
  row,
  near,
  places,
  stationsReady,
  stationsFailed,
  platforms,
  trips,
  tripsPending,
  routes,
  routesPending,
  onRoute,
}: {
  lang: Lang;
  copy: PageCopy;
  row: Row;
  near: Near;
  places: ClientPlace[];
  stationsReady: boolean;
  stationsFailed: boolean;
  platforms: Parameters<typeof nearestStations>[0];
  /** Google's times to each place, in the order of `places`, when the Google map is up. */
  trips: (TripPair | null)[] | undefined;
  tripsPending: boolean;
  /** Our road miles and routes to each place, in the order of `places`, once the server has answered. */
  routes: (RoadRoute | null)[] | undefined;
  routesPending: boolean;
  /** Draw this home's route to place `i` on the map. */
  onRoute: (i: number) => void;
}) => {
  const { point, listing } = row;
  if (!point) return <p className="mt-3 text-sm text-gray-500">{copy.notOnMap}</p>;

  const stations = stationsReady ? nearestStations(platforms, point) : [];
  const bus = busLine(near.bus ?? null, lang);
  const exits = (near.exits ?? []).slice(0, 2);
  const from = homeAddress(listing);

  const dining: ReactNode = near.dining ? (
    diningLine(near.dining, point, lang) ?? copy.noDining
  ) : near.diningPending ? (
    <Pending>{copy.findingDining}</Pending>
  ) : near.diningFailed ? (
    <Pending>{copy.diningFailed}</Pending>
  ) : (
    copy.noDining
  );

  return (
    <ul className="mt-3 space-y-2 text-sm text-gray-700">
      {places.map((place, i) => {
        const road = routes?.[i] ?? null;
        const miles = milesTo(point, place);
        const straight = miles === null ? '' : milesText(miles, lang);
        const timed = tripLine(trips?.[i], lang, road?.miles ?? null);
        const urls = commuteUrls(from, place);
        return (
          <li key={`${place.lat},${place.lon},${i}`} className="rounded-lg bg-bone px-3 py-2.5">
            <span className="flex items-start gap-2.5">
              <Star className="mt-0.5 h-4 w-4 shrink-0 text-champagne-ink" aria-hidden />
              {timed ? (
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{placeName(place)}</span>
                  <span className="numeral">: {timed}</span>
                </span>
              ) : road ? (
                <span className="min-w-0">
                  {copy.fromPlaceByRoad(
                    <span className="numeral font-semibold text-ink">{milesText(road.miles, lang)}</span>,
                    placeName(place)
                  )}
                  {tripsPending && (
                    <span className="block">
                      <Pending>{copy.timing}</Pending>
                    </span>
                  )}
                </span>
              ) : (
                <span className="min-w-0">
                  {copy.fromPlace(<span className="numeral font-semibold text-ink">{straight}</span>, placeName(place))}
                  {!routesPending && <span className="text-gray-500"> {copy.straightLine}</span>}
                  {(tripsPending || routesPending) && (
                    <span className="block">
                      <Pending>{tripsPending ? copy.timing : copy.routing}</Pending>
                    </span>
                  )}
                </span>
              )}
            </span>
            <span className="mt-2 flex flex-wrap gap-2 pl-6">
              <button type="button" onClick={() => openCommute(urls.drive)} className={pill('outline', 'xs')}>
                <Car className="h-3.5 w-3.5" aria-hidden />
                {copy.drive}
              </button>
              <button type="button" onClick={() => openCommute(urls.transit)} className={pill('outline', 'xs')}>
                <TrainFront className="h-3.5 w-3.5" aria-hidden />
                {copy.transit}
              </button>
              {road && (
                <button
                  type="button"
                  onClick={() => onRoute(i)}
                  className={pill('outline', 'xs')}
                  aria-label={copy.routeTo(placeName(place))}
                >
                  <Route className="h-3.5 w-3.5" aria-hidden />
                  {copy.route}
                </button>
              )}
            </span>
          </li>
        );
      })}

      <Line icon={TrainFront}>
        {stations.length > 0 ? (
          stations.map((s) => (
            <span key={s.id} className="block">
              {stationLine(s, lang)}
            </span>
          ))
        ) : stationsFailed ? (
          <Pending>{copy.stationsFailed}</Pending>
        ) : (
          <Pending>{copy.findingStations}</Pending>
        )}
      </Line>
      <Line icon={Bus}>{bus ?? (near.busPending ? <Pending>{copy.checkingBuses}</Pending> : copy.noBus)}</Line>
      <Line icon={Utensils}>{dining}</Line>
      <Line icon={Car}>
        {exits.length > 0 ? (
          exits.map((e) => (
            <span key={e.id} className="block">
              {exitLine(e, lang)}
            </span>
          ))
        ) : near.exitsPending ? (
          <Pending>{copy.findingHighways}</Pending>
        ) : (
          copy.noHighway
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
  const lang: Lang = picks?.language ?? 'en';
  const copy = COPY[lang];
  const words = CARD_WORDS[lang];

  // Google's map when the site has a key and it has not failed this visit. A map
  // the server's counter refused (this month's free map loads spent) is a
  // failure like any other: the free map, and the free sources beside it.
  const [googleFailed, setGoogleFailed] = useState(false);
  const google = SITE.googleMapsKey !== '' && !googleFailed;
  // Google's restaurants and times only once its map is actually on the page:
  // its terms allow them nowhere else, and a refused map must ask for neither.
  const [googleUp, setGoogleUp] = useState(false);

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
  // The T's lines are drawn by us only on the OpenStreetMap map; Google draws its own.
  const linesQuery = useQuery({
    queryKey: ['mbta-lines'],
    queryFn: async () => transitLines(await fetchTransitLines()),
    enabled: showing && !google,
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

  /* ---- Google: travel times ---------------------------------------------- */

  // What the server is asked about: homes on this message, inside Massachusetts.
  const locatedSig = located.map((r) => `${r.mls}@${r.point.lat},${r.point.lon}`).join(';');
  const homesAt: HomeAt[] = useMemo(
    () =>
      located
        .filter((r) => inPlaceBounds(r.point))
        .slice(0, GOOGLE_HOMES_MAX)
        .map((r) => ({ mls: r.mls, lat: r.point.lat, lon: r.point.lon })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locatedSig]
  );
  const homesSig = homesAt.map((h) => h.mls).join(',');

  /* ---- Buses, restaurants and exits, from the free sources --------------- */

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
  // Every restaurant within walking distance (or the nearest within a mile),
  // from the squares stored on this site.
  const diningQueries = useQueries({
    queries: located.map((r) => ({
      queryKey: ['picks-dining', r.point.lat, r.point.lon, lang],
      queryFn: async () =>
        diningOnMap(
          storedDining(await fetchStoredDining(r.point, DINING_LOOK_MILES), r.point, DINING_LOOK_MILES, lang),
          r.point,
          NEAR.diningMiles
        ),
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
    ...[busQueries, diningQueries, exitQueries].map((qs) =>
      qs.map((q) => q.dataUpdatedAt + q.status + q.fetchStatus).join(',')
    ),
  ].join('|');
  const nearby = useMemo(() => {
    const out: Record<string, Near> = {};
    located.forEach((r, i) => {
      out[r.mls] = {
        bus: busQueries[i]?.data ?? null,
        dining: diningQueries[i]?.data ?? null,
        exits: exitQueries[i]?.data ?? null,
        busPending: busQueries[i]?.isPending ?? false,
        diningPending: diningQueries[i]?.isPending ?? false,
        diningFailed: diningQueries[i]?.isError ?? false,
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
      // The server's reasons are English; a Vietnamese page says its own.
      setPlaceProblem(
        lang === 'en' && err instanceof Error ? err.message : copy.places.couldNotSave
      );
    } finally {
      setSaving(false);
    }
  };

  // Travel times are asked for the places as SAVED: the server reads them from
  // the message, so a place still being saved would come back as the old set.
  const placesSig = placeSignature(places).join(';');
  const tripsQuery = useQuery({
    queryKey: ['picks-trips', key, homesSig, placesSig],
    queryFn: () => fetchTrips(key, homesAt, places),
    enabled: google && googleUp && !saving && places.length > 0 && homesAt.length > 0,
    ...FOR_THE_VISIT,
  });
  const trips = google && tripsQuery.isSuccess && tripsQuery.data ? tripsQuery.data.trips : null;
  const tripsPending = google && places.length > 0 && (saving || !googleUp || tripsQuery.fetchStatus === 'fetching');

  // Road miles and routes, worked out by the site and kept, on either map. A
  // failure leaves the straight lines, which is what the page showed before.
  const routesQuery = useQuery({
    queryKey: ['picks-routes', key, homesSig, placesSig],
    queryFn: () => fetchRoutes(key, homesAt, places),
    enabled: !saving && places.length > 0 && homesAt.length > 0,
    ...FOR_THE_VISIT,
    retry: 1,
  });
  const roads = routesQuery.isSuccess && routesQuery.data ? routesQuery.data : null;
  const routesPending = places.length > 0 && (saving || routesQuery.fetchStatus === 'fetching');
  const roadMiles = (mls: string, i: number): number | null => roads?.[mls]?.[i]?.miles ?? null;

  const [sortBy, setSortBy] = useState<number | null>(null);
  useEffect(() => {
    if (sortBy !== null && sortBy >= places.length) setSortBy(null);
  }, [places, sortBy]);

  const ordered =
    sortBy === null || !places[sortBy]
      ? rows
      : trips
      ? sortByTrip(
          rows,
          places[sortBy],
          (mls) => trips[mls]?.[sortBy]?.drive?.minutes ?? null,
          (mls) => roadMiles(mls, sortBy)
        )
      : sortByPlace(rows, places[sortBy], (row) => roadMiles(row.mls, sortBy));

  /* ---- The map and the cards, together ----------------------------------- */

  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const googleLayers = useMemo(
    () => ({ transit: layers.transit, bus: layers.bus, dining: layers.dining }),
    [layers.transit, layers.bus, layers.dining]
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);

  const mapHomes: MapHome[] = useMemo(
    () =>
      rows.map((r) => ({
        mls: r.mls,
        n: r.n,
        point: r.point,
        label: `${[r.listing.address, r.listing.town].filter(Boolean).join(', ')} · ${words.price(r.listing.list_price)}${
          r.listing.prop_type === 'RN' ? words.perMonth : ''
        }`,
      })),
    [rows, words]
  );
  const stations = useMemo(
    () => (platformsQuery.data ? stationDots(platformsQuery.data) : null),
    [platformsQuery.data]
  );

  const pickFromMap = (mls: string) => {
    setSelected(mls);
    document.getElementById(`home-${mls}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const showOnMap = (mls: string, fit?: LatLon[]) => {
    setSelected(mls);
    setFocus({ mls, fit });
    if (isPhoneWidth()) mapBox.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // The selected home's routes, drawn on whichever map is up.
  const selectedRoutes = useMemo(
    () => (selected && roads?.[selected] ? roads[selected].flatMap((r) => (r ? [decodePolyline(r.path)] : [])) : []),
    [selected, roads]
  );
  const showRoute = (mls: string, i: number) => {
    const route = roads?.[mls]?.[i];
    showOnMap(mls, route ? decodePolyline(route.path) : undefined);
  };

  const gone =
    picks && live.isSuccess
      ? goneNotice(picks.homes.filter((h) => !live.data.has(h.mlsNumber)).map(goneLine), lang)
      : null;

  // Google draws every highway itself, so that switch is the OpenStreetMap map's alone.
  const chips: MapLayer[] = google ? ['transit', 'bus', 'dining'] : ['transit', 'bus', 'dining', 'highways'];
  const chipLabel = (layer: MapLayer) => (google && layer === 'dining' ? copy.googleDining : copy.layers[layer]);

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
        {copy.textKevin}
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
          <span className="sr-only">{copy.loading}</span>
        </div>
      );
    }
    if (state === 'invalid') {
      return (
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <p className="text-xl font-semibold text-ink">{copy.invalidTitle}</p>
          <p className="mt-2 leading-relaxed text-gray-700">{copy.invalidBody}</p>
          {contact}
        </div>
      );
    }
    if (state === 'error') {
      return (
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <p className="text-xl font-semibold text-ink">{copy.errorTitle}</p>
          <p className="mt-2 leading-relaxed text-gray-700">{copy.errorBody}</p>
          <button type="button" onClick={() => page.refetch()} className={pill('ink', 'sm', 'group mt-6')}>
            {copy.tryAgain}
          </button>
        </div>
      );
    }

    const mapClass = 'h-[55vh] min-h-[320px] lg:h-[calc(100vh-10rem)]';

    return (
      <>
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-8">
          {/* The map: on top on a phone, pinned beside the list on a laptop. */}
          <div className="lg:order-2">
            <div ref={mapBox} className="scroll-mt-24 lg:sticky lg:top-24">
              <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={copy.layersLabel}>
                {chips.map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={layers[id]}
                    onClick={() => setLayers((cur) => ({ ...cur, [id]: !cur[id] }))}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink ${
                      layers[id]
                        ? 'border-ink-deep bg-ink-deep text-white'
                        : 'border-gray-300 bg-white text-gray-500 hover:border-gray-400'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                      style={{ background: SWATCHES[id], opacity: layers[id] ? 1 : 0.45 }}
                      aria-hidden
                    />
                    {chipLabel(id)}
                  </button>
                ))}
              </div>
              {google ? (
                <GooglePicksMap
                  apiKey={SITE.googleMapsKey}
                  lang={lang}
                  homes={mapHomes}
                  settled={points.isSuccess || points.isError}
                  places={places}
                  layers={googleLayers}
                  selected={selected}
                  focus={focus}
                  routes={selectedRoutes}
                  onSelect={pickFromMap}
                  reserve={() => reserveGoogleMap(key)}
                  onReady={() => setGoogleUp(true)}
                  onFail={() => setGoogleFailed(true)}
                  label={copy.mapLabel}
                  className={mapClass}
                />
              ) : (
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
                  routes={selectedRoutes}
                  onSelect={pickFromMap}
                  label={copy.mapLabel}
                  lang={lang}
                  className={mapClass}
                />
              )}
              <p className="mt-2 text-xs leading-relaxed text-gray-500">
                {google ? copy.mapNoteGoogle(departDay(tripsQuery.data?.departAt ?? null, lang)) : copy.mapNote}
                {!google && (linesQuery.isError || platformsQuery.isError) ? copy.linesFailed : ''}
              </p>
            </div>
          </div>

          <div className="mt-8 lg:order-1 lg:mt-0">
            <PlacesBox
              copy={copy.places}
              places={places}
              onAdd={(place) => store([...places, place].slice(0, MAX_PLACES))}
              onRemove={(i) => store(places.filter((_, j) => j !== i))}
              saving={saving}
              problem={placeProblem}
            />

            {places.length > 0 && rows.length > 1 && (
              <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label={copy.orderLabel}>
                <span className="text-sm text-gray-600">{copy.order}</span>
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
                    {choice === null ? copy.kevinsOrder : copy.closestTo(placeName(places[choice]))}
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
                <p className="font-semibold text-ink">{copy.noneListed}</p>
                <p className="mt-1 text-sm text-gray-700">{copy.noneListedBody}</p>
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
                      <ListingCard listing={row.listing} lang={lang} />
                      {/* The pin's number, over the photo's free corner. A sibling of the
                          card's link, never inside it, like the card's own heart. */}
                      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/3]">
                        <span
                          className="numeral absolute bottom-3 left-3 flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink-deep bg-champagne text-sm font-bold text-ink-deep shadow"
                          aria-label={copy.homeOnMap(row.n)}
                        >
                          {row.n}
                        </span>
                      </div>
                    </div>
                    <NearbyBlock
                      lang={lang}
                      copy={copy}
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
                      trips={trips ? trips[row.mls] ?? [] : undefined}
                      tripsPending={tripsPending}
                      routes={roads ? roads[row.mls] ?? [] : undefined}
                      routesPending={routesPending}
                      onRoute={(i) => showRoute(row.mls, i)}
                    />
                    {row.point && (
                      <button
                        type="button"
                        onClick={() => showOnMap(row.mls)}
                        className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-champagne-ink underline decoration-champagne underline-offset-4 hover:text-ink"
                      >
                        <MapPin className="h-4 w-4" aria-hidden />
                        {copy.showOnMap}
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
          <p>{google ? copy.sourcesGoogle : copy.sources}</p>
          <p>{copy.kevinSees}</p>
        </div>
        <IdxDisclosure className="mt-6" />
      </>
    );
  };

  return (
    <PageShell
      path="/picks"
      seo={{
        title: copy.seoTitle,
        description: copy.seoDescription,
        noindex: true,
        locale: lang === 'vi' ? 'vi_VN' : undefined,
      }}
      eyebrow={copy.eyebrow}
      h1={picks ? pageHeading(picks.names, lang) : copy.h1}
      lede={picks?.note ?? copy.lede}
      heroSize="compact"
      width="wide"
      strip={false}
      actions={
        <>
          <a href={smsHref} className={pill('champagne', 'md', 'group')}>
            <MessageSquare className="h-4 w-4" aria-hidden />
            {copy.textKevin}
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
              heading: copy.cta.heading,
              body: copy.cta.body,
              button: copy.cta.button,
              contact: { to: copy.cta.to, phone: SITE.phone, tel: telHref, email: SITE.email },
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
