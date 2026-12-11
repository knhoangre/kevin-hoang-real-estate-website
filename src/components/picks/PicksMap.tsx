import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import type { BusNearby, ClientPlace, Lang, LatLon, Place, TransitLine } from '@/lib/picks';
import { placeName } from '@/lib/picks';
import { homePin, placePin } from '@/components/picks/pins';

/**
 * The map on a client's /picks page: the homes Kevin sent, numbered as their
 * cards are, with the T, buses, restaurants and highway exits around them, and
 * the places the client typed.
 *
 * LEAFLET IS IMPORTED INSIDE AN EFFECT, NEVER AT THE TOP OF THE FILE. It reads
 * `window` the moment it is imported, and every page is prerendered in Node,
 * where there is none: a top-level import would stop the build on this page.
 * The server and the first client render both draw the same empty box, so
 * nothing here can disagree with the prerendered HTML. It also keeps Leaflet in
 * this page's chunk alone.
 *
 * The box is `isolate`: Leaflet's panes carry z-indexes in the hundreds, and
 * without a stacking context of their own they sat over the fixed navbar as the
 * page scrolled under it.
 *
 * Tiles are OpenStreetMap's, as on the booklet's "Around the home" page, and the
 * credit on the map is a condition of using them.
 *
 * The selected home's road routes (`routes`) are drawn in ink, on a pane of
 * their own between the T's lines and the pins, so a route is never under a
 * line that happened to load after it.
 */

/** Between Leaflet's overlay pane (400) and its markers (600). */
const ROUTE_PANE = 'routes';

export type MapLayer = 'transit' | 'bus' | 'dining' | 'highways';

export interface MapHome {
  mls: string;
  n: number;
  point: LatLon | null;
  /** "12 Elm St, Newton · $1,250,000", for the pin's label. */
  label: string;
  /**
   * 'pick' (the default) is a home on the message, in champagne. 'result' is a
   * search result on Kevin's own page that is not on it yet, in white, so the
   * two read apart on one map.
   */
  tone?: 'pick' | 'result';
}

/**
 * What to bring into view: a home, or with `fit`, a home and everything in
 * `fit` (its route to a place, from the card's Route button).
 */
export interface MapFocus {
  mls: string;
  fit?: LatLon[];
}

export interface MapNearby {
  bus?: BusNearby | null;
  dining?: Place[] | null;
  exits?: Place[] | null;
}

interface Props {
  homes: MapHome[];
  /**
   * Whether the homes' coordinates have been looked up (found or not). The map
   * is not fitted before then: the client's saved places come with the page, a
   * moment before the homes do, and fitting to them first zoomed right into
   * somebody's workplace and then jumped out again.
   */
  settled: boolean;
  places: ClientPlace[];
  lines: TransitLine[] | null;
  stations: { name: string; lines: string; lat: number; lon: number }[] | null;
  nearby: Record<string, MapNearby>;
  layers: Record<MapLayer, boolean>;
  /** The home whose card is highlighted; its pin is drawn dark. */
  selected: string | null;
  /**
   * A home to bring into view, from its card's "Show on map". A new object each
   * press (so pressing twice works), and separate from `selected` so tapping a
   * pin highlights its card without also zooming the map under the finger.
   */
  focus: MapFocus | null;
  /** The selected home's routes to the client's places, drawn over the T and under the pins. */
  routes?: LatLon[][];
  onSelect: (mls: string) => void;
  className?: string;
  /** What a screen reader is told the map is. */
  label?: string;
  /** The page's language, for the words in the map's own labels. */
  lang?: Lang;
}

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/** MBTA bus yellow, as on the signs. */
const BUS = '#ffc72c';
/** A warm red for food, which nothing else on the map uses. */
const DINING = '#c2410c';
/** Highway-sign green. */
const HIGHWAY = '#006b3f';

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Centred on its point from inside a 0x0 icon, so it needs no measured size. */
const exitSign = (text: string) =>
  `<span style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:inline-block;white-space:nowrap;padding:2px 6px;border-radius:4px;background:${HIGHWAY};` +
  `color:#fff;border:1.5px solid #fff;font:600 11px/1.3 Inter,Arial,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.3);">${escape(
    text
  )}</span>`;

const PicksMap = ({
  homes,
  settled,
  places,
  lines,
  stations,
  nearby,
  layers,
  selected,
  focus,
  routes,
  onSelect,
  className = '',
  label = 'Map of the homes, with transit, restaurants and highways nearby',
  lang = 'en',
}: Props) => {
  const box = useRef<HTMLDivElement>(null);
  const leaflet = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const groups = useRef<Partial<Record<MapLayer | 'homes' | 'places' | 'routes', Leaflet.LayerGroup>>>({});
  const fitted = useRef('');
  const [ready, setReady] = useState(false);
  // Read by the pins' click handlers, which are made once per draw.
  const select = useRef(onSelect);
  select.current = onSelect;

  // Leaflet, its stylesheet and the map: once, after mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [L] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
      if (cancelled || !box.current || map.current) return;
      leaflet.current = L;
      const m = L.map(box.current, { zoomControl: true, scrollWheelZoom: true, minZoom: 8, maxZoom: 18 });
      L.tileLayer(TILES, {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(m);
      m.setView([42.33, -71.2], 11);
      m.createPane(ROUTE_PANE).style.zIndex = '450';
      map.current = m;
      setReady(true);
    })().catch((err) => console.error('The map could not load:', err));
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      groups.current = {};
    };
  }, []);

  /** Replaces one layer's group with a fresh one, drawn by `draw`. */
  const redraw = (
    name: MapLayer | 'homes' | 'places' | 'routes',
    on: boolean,
    draw: (g: Leaflet.LayerGroup) => void
  ) => {
    const L = leaflet.current;
    const m = map.current;
    if (!L || !m) return;
    groups.current[name]?.remove();
    const group = L.layerGroup();
    draw(group);
    groups.current[name] = group;
    if (on) group.addTo(m);
  };

  // The T: every line in its own colour, commuter rail dashed, and the stations.
  useEffect(() => {
    if (!ready) return;
    const L = leaflet.current!;
    redraw('transit', layers.transit, (g) => {
      for (const line of lines ?? []) {
        for (const path of line.paths) {
          L.polyline(
            path.map((p) => [p.lat, p.lon] as [number, number]),
            {
              color: line.color,
              weight: line.kind === 'commuter' ? 3 : 4.5,
              opacity: 0.85,
              dashArray: line.kind === 'commuter' ? '7 5' : undefined,
            }
          )
            .bindTooltip(escape(line.name), { sticky: true })
            .addTo(g);
        }
      }
      for (const s of stations ?? []) {
        L.circleMarker([s.lat, s.lon], { radius: 4, color: '#0d0d0f', weight: 1.5, fillColor: '#fff', fillOpacity: 1 })
          .bindTooltip(`<strong>${escape(s.name)}</strong>${s.lines ? `<br>${escape(s.lines)}` : ''}`)
          .addTo(g);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, lines, stations]);

  // What is near each home: its bus stops, restaurants and highway exits.
  useEffect(() => {
    if (!ready) return;
    const L = leaflet.current!;
    const nearbyHomes = homes.filter((h) => h.point);

    redraw('bus', layers.bus, (g) => {
      const seen = new Set<string>();
      for (const home of nearbyHomes) {
        const bus = nearby[home.mls]?.bus;
        for (const stop of bus?.stops ?? []) {
          if (seen.has(stop.id)) continue;
          seen.add(stop.id);
          L.circleMarker([stop.lat, stop.lon], { radius: 4, color: '#0d0d0f', weight: 1, fillColor: BUS, fillOpacity: 1 })
            .bindTooltip(
              `<strong>${escape(stop.name)}</strong><br>${lang === 'vi' ? 'Trạm xe buýt' : 'Bus stop'}${
                bus?.routes.length
                  ? ` · ${lang === 'vi' ? 'các tuyến gần đây' : 'routes near here'}: ${escape(bus.routes.join(', '))}`
                  : ''
              }`
            )
            .addTo(g);
        }
      }
    });

    redraw('dining', layers.dining, (g) => {
      const seen = new Set<string>();
      for (const home of nearbyHomes) {
        for (const place of nearby[home.mls]?.dining ?? []) {
          if (place.lat === null || place.lon === null) continue;
          const key = `${place.name}|${place.lat}|${place.lon}`;
          if (seen.has(key)) continue;
          seen.add(key);
          L.circleMarker([place.lat, place.lon], { radius: 3.5, color: '#fff', weight: 1, fillColor: DINING, fillOpacity: 0.95 })
            .bindTooltip(`<strong>${escape(place.name)}</strong>${place.note ? `<br>${escape(place.note)}` : ''}`)
            .addTo(g);
        }
      }
    });

    redraw('highways', layers.highways, (g) => {
      const seen = new Set<string>();
      for (const home of nearbyHomes) {
        for (const exit of (nearby[home.mls]?.exits ?? []).slice(0, 3)) {
          if (exit.lat === null || exit.lon === null) continue;
          const key = `${exit.lat}|${exit.lon}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const exitNo = exit.note.split(' · ')[0];
          L.marker([exit.lat, exit.lon], {
            icon: L.divIcon({
              html: exitSign(`${exit.name}${exitNo ? ` · ${exitNo}` : ''}`),
              className: '',
              iconSize: [0, 0],
            }),
            keyboard: false,
          })
            .bindTooltip(escape([exit.name, exit.note].filter(Boolean).join(' · ')))
            .addTo(g);
        }
      }
    });
    // The language is fixed for the visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, homes, nearby]);

  // The homes, on top of everything, and the client's places.
  useEffect(() => {
    if (!ready) return;
    const L = leaflet.current!;
    redraw('homes', true, (g) => {
      for (const home of homes) {
        if (!home.point) continue;
        const isSelected = home.mls === selected;
        L.marker([home.point.lat, home.point.lon], {
          icon: L.divIcon({ html: homePin(home.n, isSelected, home.tone), className: '', iconSize: [30, 30], iconAnchor: [15, 15] }),
          title: `${home.n}. ${home.label}`,
          alt: `${home.n}. ${home.label}`,
          zIndexOffset: isSelected ? 2000 : home.tone === 'result' ? 900 : 1000,
          riseOnHover: true,
        })
          .bindTooltip(`<strong>${home.n}.</strong> ${escape(home.label)}`, { direction: 'top', offset: [0, -14] })
          .on('click', () => select.current(home.mls))
          .addTo(g);
      }
    });
    redraw('places', true, (g) => {
      for (const place of places) {
        L.marker([place.lat, place.lon], {
          icon: L.divIcon({ html: placePin(), className: '', iconSize: [30, 30], iconAnchor: [15, 15] }),
          title: placeName(place),
          alt: placeName(place),
          zIndexOffset: 1500,
        })
          .bindTooltip(`<strong>${escape(placeName(place))}</strong><br>${escape(place.address)}`, {
            direction: 'top',
            offset: [0, -14],
          })
          .addTo(g);
      }
    });
  }, [ready, homes, places, selected]);

  // The selected home's routes: white under ink, so a route reads over a T line.
  const routesKey = (routes ?? [])
    .map((r) => (r.length ? `${r[0].lat},${r[0].lon}>${r[r.length - 1].lat},${r[r.length - 1].lon}:${r.length}` : ''))
    .join(';');
  useEffect(() => {
    if (!ready) return;
    const L = leaflet.current!;
    redraw('routes', true, (g) => {
      for (const route of routes ?? []) {
        if (route.length < 2) continue;
        const line = route.map((p) => [p.lat, p.lon] as [number, number]);
        L.polyline(line, { pane: ROUTE_PANE, color: '#fff', weight: 8, opacity: 0.9, interactive: false }).addTo(g);
        L.polyline(line, { pane: ROUTE_PANE, color: '#0d0d0f', weight: 4.5, opacity: 0.9, interactive: false }).addTo(g);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routesKey]);

  // Showing everything: refit when the set of homes or places changes, not on
  // every redraw, so a client who has zoomed in is not thrown back out.
  useEffect(() => {
    if (!ready || !settled) return;
    const L = leaflet.current!;
    const points: [number, number][] = [
      ...homes.flatMap((h) => (h.point ? [[h.point.lat, h.point.lon] as [number, number]] : [])),
      ...places.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    const key = points.map((p) => p.join(',')).join(';');
    if (points.length === 0 || key === fitted.current) return;
    fitted.current = key;
    map.current!.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 15 });
  }, [ready, settled, homes, places]);

  // A home chosen from its card: bring it into view.
  useEffect(() => {
    if (!ready || !focus) return;
    const home = homes.find((h) => h.mls === focus.mls);
    if (!home?.point) return;
    const m = map.current!;
    if (focus.fit && focus.fit.length > 0) {
      const L = leaflet.current!;
      const points = [home.point, ...focus.fit].map((p) => [p.lat, p.lon] as [number, number]);
      m.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 15, animate: true });
      return;
    }
    m.setView([home.point.lat, home.point.lon], Math.max(m.getZoom(), 15), { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focus]);

  // A layer switched on or off.
  useEffect(() => {
    if (!ready) return;
    const m = map.current!;
    for (const name of Object.keys(layers) as MapLayer[]) {
      const group = groups.current[name];
      if (!group) continue;
      if (layers[name] && !m.hasLayer(group)) group.addTo(m);
      if (!layers[name] && m.hasLayer(group)) group.remove();
    }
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

export default PicksMap;
