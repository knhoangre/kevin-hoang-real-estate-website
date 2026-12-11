import { useEffect, useRef, useState } from 'react';
import type { MapFocus, MapHome } from '@/components/picks/PicksMap';
import { homePin, placePin } from '@/components/picks/pins';
import { loadGoogleMaps, onGoogleMapsFailure } from '@/lib/googleMaps';
import { placeName, type ClientPlace, type Lang, type LatLon } from '@/lib/picks';

/**
 * The client's /picks map on Google, when the site has a Google key (Kevin chose
 * Google on 2026-12-09, capped at its free allowance). Google's own map already
 * shows what the page is about: restaurants and shops, the T's lines and
 * stations with the transit layer, bus stops, and every highway and exit. Over it
 * go the homes, numbered as their cards are, and the client's places, drawn with
 * the same pins as the OpenStreetMap map so the two read alike.
 *
 * THIS MAP IS WHY THE PAGE MAY SHOW GOOGLE'S RESTAURANT COUNTS AND TRAVEL TIMES:
 * Google's terms allow its results only with a Google map. If it fails — a bad
 * key, the day's quota spent, the script blocked — `onFail` tells the page, which
 * goes back to the OpenStreetMap map and stops showing Google's numbers.
 *
 * The pins are OverlayViews rather than Google's markers: Advanced Markers need a
 * Map ID made in the Cloud console, one more thing for Kevin to set up, and the
 * older Marker class is deprecated. The layer switches are the map's own styles,
 * which work only on a map without a Map ID — the same reason.
 *
 * The selected home's road routes are OUR data (worked out by the site on
 * OpenStreetMap's roads), drawn as plain polylines: putting your own data on a
 * Google map is what its terms allow, unlike putting Google's on another map.
 *
 * Loaded in an effect, never at render: the page is prerendered in Node.
 */

export interface GoogleLayers {
  transit: boolean;
  bus: boolean;
  dining: boolean;
}

interface Props {
  apiKey: string;
  lang: Lang;
  homes: MapHome[];
  /** Whether the homes' points have been looked up. The map fits only then. */
  settled: boolean;
  places: ClientPlace[];
  layers: GoogleLayers;
  selected: string | null;
  focus: MapFocus | null;
  /** The selected home's routes to the client's places. */
  routes?: LatLon[][];
  onSelect: (mls: string) => void;
  /**
   * Asked before every map this component creates: each is a map load against
   * Google's free allowance, and the server's counter decides whether it fits.
   * False is the same as a failure: the page draws its free map instead.
   */
  reserve: () => Promise<boolean>;
  /** The map is up. Google's restaurants and times may be asked for from now. */
  onReady: () => void;
  onFail: () => void;
  label: string;
  className?: string;
}

const styleFor = (layers: GoogleLayers): google.maps.MapTypeStyle[] => [
  // Restaurants are businesses to Google's styling; there is no switch for
  // food alone without a Map ID. The chip says "Restaurants & shops" for that.
  { featureType: 'poi.business', stylers: [{ visibility: layers.dining ? 'on' : 'off' }] },
  { featureType: 'transit.station.bus', stylers: [{ visibility: layers.bus ? 'on' : 'off' }] },
  { featureType: 'transit.station.rail', stylers: [{ visibility: layers.transit ? 'on' : 'off' }] },
  { featureType: 'transit.line', stylers: [{ visibility: layers.transit ? 'on' : 'off' }] },
];

type PinClass = new (
  position: google.maps.LatLngLiteral,
  html: string,
  title: string,
  zIndex: number,
  onClick?: () => void
) => google.maps.OverlayView;

/** A button on the map at a point, centred on it. Built once the library is in. */
const makePinClass = (OverlayView: typeof google.maps.OverlayView): PinClass =>
  class Pin extends OverlayView {
    private el: HTMLButtonElement;
    private position: google.maps.LatLngLiteral;

    constructor(position: google.maps.LatLngLiteral, html: string, title: string, zIndex: number, onClick?: () => void) {
      super();
      this.position = position;
      const el = document.createElement('button');
      el.type = 'button';
      el.innerHTML = html;
      el.title = title;
      el.setAttribute('aria-label', title);
      Object.assign(el.style, {
        position: 'absolute',
        transform: 'translate(-50%, -50%)',
        zIndex: String(zIndex),
        background: 'none',
        border: '0',
        padding: '0',
        cursor: onClick ? 'pointer' : 'default',
      });
      if (onClick) el.addEventListener('click', onClick);
      OverlayView.preventMapHitsAndGesturesFrom(el);
      this.el = el;
    }

    onAdd() {
      this.getPanes()?.overlayMouseTarget.appendChild(this.el);
    }

    draw() {
      const point = this.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(this.position));
      if (!point) return;
      this.el.style.left = `${point.x}px`;
      this.el.style.top = `${point.y}px`;
    }

    onRemove() {
      this.el.remove();
    }
  };

const isPhoneWidth = () => window.matchMedia('(max-width: 1023px)').matches;

const GooglePicksMap = ({
  apiKey,
  lang,
  homes,
  settled,
  places,
  layers,
  selected,
  focus,
  routes,
  onSelect,
  reserve,
  onReady,
  onFail,
  label,
  className = '',
}: Props) => {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const transit = useRef<google.maps.TransitLayer | null>(null);
  const Pin = useRef<PinClass | null>(null);
  const pins = useRef<google.maps.OverlayView[]>([]);
  const lines = useRef<google.maps.Polyline[]>([]);
  const Line = useRef<typeof google.maps.Polyline | null>(null);
  const fitted = useRef('');
  const [ready, setReady] = useState(false);
  const select = useRef(onSelect);
  select.current = onSelect;
  const failed = useRef(onFail);
  failed.current = onFail;
  const up = useRef(onReady);
  up.current = onReady;

  // The script, the library and the map: once, after mount.
  useEffect(() => {
    let cancelled = false;
    const off = onGoogleMapsFailure(() => failed.current());
    (async () => {
      // Counted before the script is even fetched, and once per map: a page
      // left and come back to creates a second map, and asks again.
      if (!(await reserve())) {
        if (!cancelled) failed.current();
        return;
      }
      if (cancelled) return;
      const g = await loadGoogleMaps(apiKey, lang);
      const { Map, OverlayView, Polyline, TransitLayer } = (await g.maps.importLibrary('maps')) as google.maps.MapsLibrary;
      if (cancelled || !box.current || map.current) return;
      map.current = new Map(box.current, {
        center: { lat: 42.33, lng: -71.2 },
        zoom: 11,
        minZoom: 8,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        clickableIcons: true,
        // On a phone the page scrolls past the map with one finger; on a laptop
        // the map is pinned beside the cards and the wheel zooms it.
        gestureHandling: isPhoneWidth() ? 'cooperative' : 'greedy',
        styles: styleFor(layers),
      });
      transit.current = new TransitLayer();
      if (layers.transit) transit.current.setMap(map.current);
      Pin.current = makePinClass(OverlayView);
      Line.current = Polyline;
      setReady(true);
      up.current();
    })().catch(() => failed.current());
    return () => {
      cancelled = true;
      off();
      for (const pin of pins.current) pin.setMap(null);
      pins.current = [];
      for (const line of lines.current) line.setMap(null);
      lines.current = [];
      transit.current?.setMap(null);
      map.current = null;
    };
    // The key and the language are fixed for the visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The homes and the places, redrawn when either or the selection changes.
  useEffect(() => {
    const m = map.current;
    const P = Pin.current;
    if (!ready || !m || !P) return;
    for (const pin of pins.current) pin.setMap(null);
    pins.current = [];
    for (const place of places) {
      const pin = new P({ lat: place.lat, lng: place.lon }, placePin(), `${placeName(place)}: ${place.address}`, 15);
      pin.setMap(m);
      pins.current.push(pin);
    }
    for (const home of homes) {
      if (!home.point) continue;
      const isSelected = home.mls === selected;
      const pin = new P(
        { lat: home.point.lat, lng: home.point.lon },
        homePin(home.n, isSelected, home.tone),
        `${home.n}. ${home.label}`,
        isSelected ? 30 : 20,
        () => select.current(home.mls)
      );
      pin.setMap(m);
      pins.current.push(pin);
    }
  }, [ready, homes, places, selected]);

  // The selected home's routes: white under ink, so a route reads over a T line.
  const routesKey = (routes ?? [])
    .map((r) => (r.length ? `${r[0].lat},${r[0].lon}>${r[r.length - 1].lat},${r[r.length - 1].lon}:${r.length}` : ''))
    .join(';');
  useEffect(() => {
    const m = map.current;
    const L = Line.current;
    if (!ready || !m || !L) return;
    for (const line of lines.current) line.setMap(null);
    lines.current = [];
    for (const route of routes ?? []) {
      if (route.length < 2) continue;
      const path = route.map((p) => ({ lat: p.lat, lng: p.lon }));
      for (const [color, weight, zIndex] of [
        ['#ffffff', 8, 1],
        ['#0d0d0f', 4.5, 2],
      ] as const) {
        lines.current.push(
          new L({ map: m, path, strokeColor: color, strokeOpacity: 0.9, strokeWeight: weight, zIndex, clickable: false })
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routesKey]);

  // Everything in view, once the homes are placed, and again only when the set
  // of points changes, so a client who has zoomed in is not thrown back out.
  useEffect(() => {
    const m = map.current;
    if (!ready || !settled || !m) return;
    const points = [
      ...homes.flatMap((h) => (h.point ? [{ lat: h.point.lat, lng: h.point.lon }] : [])),
      ...places.map((p) => ({ lat: p.lat, lng: p.lon })),
    ];
    const key = points.map((p) => `${p.lat},${p.lng}`).join(';');
    if (points.length === 0 || key === fitted.current) return;
    fitted.current = key;
    if (points.length === 1) {
      m.setCenter(points[0]);
      m.setZoom(15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const p of points) bounds.extend(p);
    m.fitBounds(bounds, 48);
    google.maps.event.addListenerOnce(m, 'idle', () => {
      if ((m.getZoom() ?? 0) > 15) m.setZoom(15);
    });
  }, [ready, settled, homes, places]);

  // A home chosen from its card.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !focus) return;
    const home = homes.find((h) => h.mls === focus.mls);
    if (!home?.point) return;
    if (focus.fit && focus.fit.length > 0) {
      const bounds = new google.maps.LatLngBounds();
      for (const p of [home.point, ...focus.fit]) bounds.extend({ lat: p.lat, lng: p.lon });
      m.fitBounds(bounds, 48);
      return;
    }
    m.panTo({ lat: home.point.lat, lng: home.point.lon });
    if ((m.getZoom() ?? 0) < 15) m.setZoom(15);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focus]);

  // A layer switched on or off.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    m.setOptions({ styles: styleFor(layers) });
    transit.current?.setMap(layers.transit ? m : null);
  }, [ready, layers]);

  return (
    <div
      ref={box}
      className={`isolate z-0 overflow-hidden rounded-xl border border-gray-200 bg-[#eceae4] ${className}`}
      role="region"
      aria-label={label}
    />
  );
};

export default GooglePicksMap;
