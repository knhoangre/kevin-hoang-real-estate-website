/**
 * Road miles and the route itself, worked out on roads the site stores
 * (public/data/roads/, written by scripts/sync-roads.py from the Overture Maps
 * Foundation's transportation data, which is OpenStreetMap's roads).
 *
 * Kevin asked on 2026-12-10 for the route and the miles from one place to
 * another, because a straight line is not good enough, and to keep what comes
 * out for analysis. No service could give both: Google's terms forbid keeping
 * its results, openrouteservice's free plan forbids business use, and the
 * OpenStreetMap routing servers are volunteers' demos. So this is a small
 * router of our own. The `routes` action of listing-page runs it once per home
 * and place and stores the answer in listing_send_routes.
 *
 * PURE, apart from the `load` function passed in: the edge function fetches the
 * squares from the site, scripts/picks-check.ts reads them from disk.
 *
 * How it chooses a route: the quickest by free-flow time (a road's speed limit
 * or its class), the way a satnav with no traffic would, and it reports the
 * MILES of that route. One-ways are kept; turn bans are not (see the script).
 * A private or destination-only way counts as RESTRICTED_SLOWER times slower, so
 * it is driven to reach a home on it and never as a shortcut.
 *
 * Which squares are read: every square between the two ends plus a margin, when
 * that is at most DETAIL_MAX of them, which covers Greater Boston from edge to
 * edge. Further than that, the streets around each end and the big roads alone
 * (major.json) in between. A home the first try cannot reach is tried again with
 * a wider margin, then on the big roads, and only then left with no route.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

/** A square as the script writes it; see write_square in scripts/sync-roads.py. */
export interface Square {
  n: number[];
  e: number[];
  k: number[];
  g: number[];
}

/** One square by key ("846_-1425"), or "major" for major.json. Null where there is no road. */
export type LoadSquare = (key: string) => Promise<Square | null>;

/** 1/20 of a degree. TILE in scripts/sync-roads.py must agree (picks-check reads both). */
export const TILE = 20;

/** Where there are roads: the script's box. */
export const ROAD_BOX = { lat0: 41.18, lat1: 42.95, lon0: -73.55, lon1: -69.85 } as const;

export const F_ONEWAY = 1;
export const F_NOSNAP = 2;
export const F_MAJOR = 4;
export const F_RESTRICTED = 8;

export const RESTRICTED_SLOWER = 5;

/**
 * Ordinary roads are driven this much slower than their speed limit or class
 * allows; motorways and ramps are not. It stands in for traffic lights and
 * turns, which the stored roads do not carry. Measured 2026-12-11 against OSRM
 * (the open route engine, run locally on OpenStreetMap's Massachusetts file)
 * on 150 trips from real listings to eight workplaces: at 1.1 the miles agreed
 * to 0.3% at the median, within 7.8% on nine trips in ten, 0.3% long on
 * average; at 1.0 they ran 2.2% short, because a stretch of city streets looked
 * quicker than the highway beside it. A charge per junction was tried and was
 * far worse: a residential block is a junction, so every street paid it.
 */
export const STREET_SLOWER = 1.1;

/** The most squares read in full for one trip: Greater Boston is about 120. */
export const DETAIL_MAX = 150;

/** Homes routed together on one map may share up to this many squares. */
const GROUP_MAX = 220;

/** A home or a place further than this from any street gets no route. */
export const SNAP_MAX_M = 1609;

const METERS_PER_MILE = 1609.344;

export const squareKey = (lat: number, lon: number): string => `${Math.floor(lat * TILE)}_${Math.floor(lon * TILE)}`;

export const inRoadBox = (p: LatLon): boolean =>
  p.lat > ROAD_BOX.lat0 && p.lat < ROAD_BOX.lat1 && p.lon > ROAD_BOX.lon0 && p.lon < ROAD_BOX.lon1;

/** A square read defensively: anything malformed is no square at all. */
export const parseSquare = (raw: unknown): Square | null => {
  if (!raw || typeof raw !== 'object') return null;
  const { n, e, k, g } = raw as Record<string, unknown>;
  const nums = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
  if (!nums(n) || !nums(e) || !nums(k) || !nums(g)) return null;
  if (n.length % 2 !== 0 || e.length % 5 !== 0 || k.length !== e.length / 5) return null;
  if (k.reduce((s, c) => s + c, 0) * 2 !== g.length) return null;
  const nodes = n.length / 2;
  for (let i = 0; i < e.length; i += 5) {
    if (e[i] < 0 || e[i] >= nodes || e[i + 1] < 0 || e[i + 1] >= nodes) return null;
  }
  return { n, e, k, g };
};

/* -------------------------------------------------------------------------- */
/* Which squares                                                               */
/* -------------------------------------------------------------------------- */

const range = (a: LatLon, b: LatLon, margin: number): string[] => {
  const y0 = Math.floor(Math.min(a.lat, b.lat) * TILE) - margin;
  const y1 = Math.floor(Math.max(a.lat, b.lat) * TILE) + margin;
  const x0 = Math.floor(Math.min(a.lon, b.lon) * TILE) - margin;
  const x1 = Math.floor(Math.max(a.lon, b.lon) * TILE) + margin;
  const out: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(`${y}_${x}`);
  return out;
};

/**
 * The squares one trip reads: everything between the ends with `margin`
 * squares around, or, past DETAIL_MAX of them, the 3x3 around each end and
 * the big roads.
 */
export const squaresForTrip = (a: LatLon, b: LatLon, margin = 1): { keys: string[]; major: boolean } => {
  const keys = range(a, b, margin);
  if (keys.length <= DETAIL_MAX) return { keys, major: false };
  return { keys: [...new Set([...range(a, a, 1), ...range(b, b, 1)])], major: true };
};

/* -------------------------------------------------------------------------- */
/* The graph                                                                   */
/* -------------------------------------------------------------------------- */

interface Graph {
  lat: Float64Array;
  lon: Float64Array;
  /** Per edge: its two nodes, meters, free-flow seconds, flags, and its shape's interior points. */
  ea: Int32Array;
  eb: Int32Array;
  em: Float64Array;
  es: Float64Array;
  ef: Uint8Array;
  shapeStart: Int32Array;
  shapeCount: Int32Array;
  shape: Float64Array;
  /** Arcs arriving at each node, for searching backwards from the place: CSR by node. */
  inStart: Int32Array;
  inEdge: Int32Array;
  /** 1 when the arc runs a -> b, 0 when b -> a. */
  inForward: Uint8Array;
  /** Edges by the square they were read from, for snapping. */
  bySquare: Map<string, number[]>;
}

/** Joins squares into one graph. Nodes are matched by position; an edge read twice is kept once. */
export const buildGraph = (squares: Map<string, Square>): Graph => {
  const nodeIndex = new Map<string, number>();
  const lat: number[] = [];
  const lon: number[] = [];
  const nodeOf = (y: number, x: number): number => {
    const key = `${y},${x}`;
    let i = nodeIndex.get(key);
    if (i === undefined) {
      i = lat.length;
      nodeIndex.set(key, i);
      lat.push(y / 1e6);
      lon.push(x / 1e6);
    }
    return i;
  };

  const seen = new Map<string, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const em: number[] = [];
  const es: number[] = [];
  const ef: number[] = [];
  const shapeStart: number[] = [];
  const shapeCount: number[] = [];
  const shape: number[] = [];
  const bySquare = new Map<string, number[]>();

  for (const [key, sq] of squares) {
    const local: number[] = [];
    for (let i = 0; i < sq.n.length; i += 2) local.push(nodeOf(sq.n[i], sq.n[i + 1]));
    const mine: number[] = [];
    let g = 0;
    for (let j = 0, i = 0; i < sq.e.length; i += 5, j++) {
      const a = local[sq.e[i]];
      const b = local[sq.e[i + 1]];
      const count = sq.k[j];
      const id = `${a},${b},${sq.e[i + 2]},${sq.e[i + 4]}`;
      const known = seen.get(id);
      if (known !== undefined) {
        mine.push(known);
        g += count * 2;
        continue;
      }
      const edge = ea.length;
      seen.set(id, edge);
      mine.push(edge);
      ea.push(a);
      eb.push(b);
      em.push(sq.e[i + 2]);
      es.push(sq.e[i + 3] / 10);
      ef.push(sq.e[i + 4]);
      shapeStart.push(shape.length);
      shapeCount.push(count);
      let y = Math.round(sq.n[sq.e[i] * 2] / 10);
      let x = Math.round(sq.n[sq.e[i] * 2 + 1] / 10);
      for (let c = 0; c < count; c++) {
        y += sq.g[g++];
        x += sq.g[g++];
        shape.push(y / 1e5, x / 1e5);
      }
    }
    if (key !== 'major') bySquare.set(key, mine);
  }

  // Arcs arriving at each node: a -> b always arrives at b; a two-way road
  // also arrives at a.
  const nodes = lat.length;
  const counts = new Int32Array(nodes + 1);
  for (let e = 0; e < ea.length; e++) {
    counts[eb[e] + 1]++;
    if (!(ef[e] & F_ONEWAY)) counts[ea[e] + 1]++;
  }
  for (let i = 0; i < nodes; i++) counts[i + 1] += counts[i];
  const inStart = counts.slice();
  const fill = counts.slice();
  const inEdge = new Int32Array(counts[nodes]);
  const inForward = new Uint8Array(counts[nodes]);
  for (let e = 0; e < ea.length; e++) {
    let at = fill[eb[e]]++;
    inEdge[at] = e;
    inForward[at] = 1;
    if (!(ef[e] & F_ONEWAY)) {
      at = fill[ea[e]]++;
      inEdge[at] = e;
      inForward[at] = 0;
    }
  }

  return {
    lat: Float64Array.from(lat),
    lon: Float64Array.from(lon),
    ea: Int32Array.from(ea),
    eb: Int32Array.from(eb),
    em: Float64Array.from(em),
    es: Float64Array.from(es),
    ef: Uint8Array.from(ef),
    shapeStart: Int32Array.from(shapeStart),
    shapeCount: Int32Array.from(shapeCount),
    shape: Float64Array.from(shape),
    inStart,
    inEdge,
    inForward,
    bySquare,
  };
};

/** An edge's whole shape, from a to b. */
const edgeShape = (graph: Graph, e: number): LatLon[] => {
  const out: LatLon[] = [{ lat: graph.lat[graph.ea[e]], lon: graph.lon[graph.ea[e]] }];
  const start = graph.shapeStart[e];
  for (let c = 0; c < graph.shapeCount[e]; c++) {
    out.push({ lat: graph.shape[start + c * 2], lon: graph.shape[start + c * 2 + 1] });
  }
  out.push({ lat: graph.lat[graph.eb[e]], lon: graph.lon[graph.eb[e]] });
  return out;
};

/* -------------------------------------------------------------------------- */
/* Distances and snapping                                                      */
/* -------------------------------------------------------------------------- */

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export const metersBetween = (a: LatLon, b: LatLon): number => {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

interface Snap {
  edge: number;
  /** Share of the edge's length from a to the snapped point. */
  share: number;
  point: LatLon;
  /** Straight meters from the address to the street. */
  off: number;
}

/**
 * The nearest point on a street a trip can start or end on (no motorway, no
 * ramp), in the square around `p` and the eight beside it.
 */
export const snap = (graph: Graph, p: LatLon): Snap | null => {
  const kx = Math.cos(rad(p.lat)) * 111320;
  const ky = 110574;
  const y0 = Math.floor(p.lat * TILE);
  const x0 = Math.floor(p.lon * TILE);
  const tried = new Set<number>();
  let best: { edge: number; d2: number; seg: number; t: number; shape: LatLon[] } | null = null;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (const e of graph.bySquare.get(`${y0 + dy}_${x0 + dx}`) ?? []) {
        if (tried.has(e) || graph.ef[e] & F_NOSNAP) continue;
        tried.add(e);
        const pts = edgeShape(graph, e);
        for (let s = 0; s < pts.length - 1; s++) {
          const ax = (pts[s].lon - p.lon) * kx;
          const ay = (pts[s].lat - p.lat) * ky;
          const bx = (pts[s + 1].lon - p.lon) * kx;
          const by = (pts[s + 1].lat - p.lat) * ky;
          const dx2 = bx - ax;
          const dy2 = by - ay;
          const len2 = dx2 * dx2 + dy2 * dy2;
          const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx2 + ay * dy2) / len2));
          const cx = ax + t * dx2;
          const cy = ay + t * dy2;
          const d2 = cx * cx + cy * cy;
          if (!best || d2 < best.d2) best = { edge: e, d2, seg: s, t, shape: pts };
        }
      }
    }
  }
  if (!best || Math.sqrt(best.d2) > SNAP_MAX_M) return null;
  const { shape, seg, t } = best;
  const point = {
    lat: shape[seg].lat + (shape[seg + 1].lat - shape[seg].lat) * t,
    lon: shape[seg].lon + (shape[seg + 1].lon - shape[seg].lon) * t,
  };
  let along = 0;
  let total = 0;
  for (let s = 0; s < shape.length - 1; s++) {
    const d = metersBetween(shape[s], shape[s + 1]);
    if (s < seg) along += d;
    if (s === seg) along += d * t;
    total += d;
  }
  return { edge: best.edge, share: total > 0 ? along / total : 0, point, off: Math.sqrt(best.d2) };
};

/** The part of an edge's shape between two shares of its length, in that order. */
const partOf = (graph: Graph, e: number, from: number, to: number): LatLon[] => {
  const pts = edgeShape(graph, e);
  const forward = from <= to;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const cumulative = [0];
  for (let s = 0; s < pts.length - 1; s++) cumulative.push(cumulative[s] + metersBetween(pts[s], pts[s + 1]));
  const total = cumulative[cumulative.length - 1] || 1;
  const at = (share: number): LatLon => {
    const d = share * total;
    for (let s = 0; s < pts.length - 1; s++) {
      if (d <= cumulative[s + 1] || s === pts.length - 2) {
        const span = cumulative[s + 1] - cumulative[s] || 1;
        const t = Math.max(0, Math.min(1, (d - cumulative[s]) / span));
        return { lat: pts[s].lat + (pts[s + 1].lat - pts[s].lat) * t, lon: pts[s].lon + (pts[s + 1].lon - pts[s].lon) * t };
      }
    }
    return pts[pts.length - 1];
  };
  const out = [at(lo)];
  for (let s = 1; s < pts.length - 1; s++) {
    if (cumulative[s] > lo * total && cumulative[s] < hi * total) out.push(pts[s]);
  }
  out.push(at(hi));
  return forward ? out : out.reverse();
};

/* -------------------------------------------------------------------------- */
/* The search                                                                  */
/* -------------------------------------------------------------------------- */

/** A binary heap of node ids by cost, with stale entries skipped on the way out. */
class Heap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  push(id: number, key: number): void {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      ids[i] = ids[up];
      keys[i] = keys[up];
      i = up;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): [number, number] {
    const ids = this.ids;
    const keys = this.keys;
    const top: [number, number] = [ids[0], keys[0]];
    const lastId = ids.pop() as number;
    const lastKey = keys.pop() as number;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= lastKey) break;
        ids[i] = ids[child];
        keys[i] = keys[child];
        i = child;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

/** Free-flow seconds to drive an edge: see STREET_SLOWER. */
const timeOf = (graph: Graph, e: number): number => (graph.ef[e] & F_NOSNAP ? graph.es[e] : graph.es[e] * STREET_SLOWER);

/** What the search pays for an edge: its time, or RESTRICTED_SLOWER times that on a private way. */
const costOf = (graph: Graph, e: number): number =>
  graph.ef[e] & F_RESTRICTED ? timeOf(graph, e) * RESTRICTED_SLOWER : timeOf(graph, e);

export interface RoadTrip {
  /** Road miles from the home to the place, including the walk to each street. */
  miles: number;
  /** Free-flow minutes: kept for analysis, never shown. */
  minutes: number;
  /** From the home to the place. */
  path: LatLon[];
}

/** Whether an edge may be driven from b to a. Every edge may be driven from a to b. */
const backwardOk = (graph: Graph, e: number) => !(graph.ef[e] & F_ONEWAY);

/**
 * Every home's trip to one place, from one search run backwards from the place.
 * A home not reached is absent from the answer.
 */
export const tripsTo = (graph: Graph, place: LatLon, homes: { id: string; point: LatLon }[]): Map<string, RoadTrip> => {
  const out = new Map<string, RoadTrip>();
  const end = snap(graph, place);
  if (!end) return out;
  const starts = homes.map((h) => ({ ...h, at: snap(graph, h.point) })).filter((h) => h.at !== null) as {
    id: string;
    point: LatLon;
    at: Snap;
  }[];
  if (starts.length === 0) return out;

  const nodes = graph.lat.length;
  const cost = new Float64Array(nodes).fill(Infinity);
  const secs = new Float64Array(nodes);
  const mets = new Float64Array(nodes);
  /** The edge taken from each node toward the place, and which way along it. */
  const viaEdge = new Int32Array(nodes).fill(-1);
  const viaForward = new Uint8Array(nodes);
  const done = new Uint8Array(nodes);
  const heap = new Heap();

  // The place lies on edge `end.edge`: reached from its a by driving forward,
  // from its b by driving backward along it.
  const pe = end.edge;
  {
    const a = graph.ea[pe];
    cost[a] = costOf(graph, pe) * end.share;
    secs[a] = timeOf(graph, pe) * end.share;
    mets[a] = graph.em[pe] * end.share;
    heap.push(a, cost[a]);
  }
  if (backwardOk(graph, pe)) {
    const b = graph.eb[pe];
    const c = costOf(graph, pe) * (1 - end.share);
    if (c < cost[b]) {
      cost[b] = c;
      secs[b] = timeOf(graph, pe) * (1 - end.share);
      mets[b] = graph.em[pe] * (1 - end.share);
      heap.push(b, c);
    }
  }

  // Nodes a home leaves from: the ends of its own edge, as far as one-ways allow.
  const needed = new Set<number>();
  for (const h of starts) {
    needed.add(graph.eb[h.at.edge]);
    if (backwardOk(graph, h.at.edge)) needed.add(graph.ea[h.at.edge]);
  }
  let left = needed.size;

  while (heap.size > 0 && left > 0) {
    const [v, c] = heap.pop();
    if (done[v] || c > cost[v]) continue;
    done[v] = 1;
    if (needed.has(v)) left--;
    for (let i = graph.inStart[v]; i < graph.inStart[v + 1]; i++) {
      const e = graph.inEdge[i];
      const fwd = graph.inForward[i] === 1;
      const u = fwd ? graph.ea[e] : graph.eb[e];
      if (done[u]) continue;
      const next = c + costOf(graph, e);
      if (next < cost[u]) {
        cost[u] = next;
        secs[u] = secs[v] + timeOf(graph, e);
        mets[u] = mets[v] + graph.em[e];
        viaEdge[u] = e;
        viaForward[u] = fwd ? 1 : 0;
        heap.push(u, next);
      }
    }
  }

  for (const h of starts) {
    const e = h.at.edge;
    // Leave the home's street by its b end (driving forward) or its a end.
    const options: { node: number; c: number; s: number; m: number; share: number }[] = [];
    const b = graph.eb[e];
    if (cost[b] < Infinity) {
      options.push({
        node: b,
        c: cost[b] + costOf(graph, e) * (1 - h.at.share),
        s: secs[b] + timeOf(graph, e) * (1 - h.at.share),
        m: mets[b] + graph.em[e] * (1 - h.at.share),
        share: 1,
      });
    }
    const a = graph.ea[e];
    if (backwardOk(graph, e) && cost[a] < Infinity) {
      options.push({
        node: a,
        c: cost[a] + costOf(graph, e) * h.at.share,
        s: secs[a] + timeOf(graph, e) * h.at.share,
        m: mets[a] + graph.em[e] * h.at.share,
        share: 0,
      });
    }
    // Home and place on the same street, in a direction it may be driven.
    let direct: { c: number; s: number; m: number } | null = null;
    if (e === pe) {
      const span = Math.abs(end.share - h.at.share);
      if (end.share >= h.at.share || backwardOk(graph, e)) {
        direct = { c: costOf(graph, e) * span, s: timeOf(graph, e) * span, m: graph.em[e] * span };
      }
    }
    const best = options.reduce<(typeof options)[number] | null>((x, y) => (!x || y.c < x.c ? y : x), null);

    let path: LatLon[];
    let m: number;
    let s: number;
    if (direct && (!best || direct.c <= best.c)) {
      path = partOf(graph, e, h.at.share, end.share);
      m = direct.m;
      s = direct.s;
    } else if (best) {
      path = partOf(graph, e, h.at.share, best.share);
      let v = best.node;
      let guard = 0;
      while (viaEdge[v] !== -1 && guard++ < nodes) {
        const via = viaEdge[v];
        const forward = viaForward[v] === 1;
        const whole = edgeShape(graph, via);
        path.push(...(forward ? whole : whole.reverse()).slice(1));
        v = forward ? graph.eb[via] : graph.ea[via];
      }
      // The last stretch, along the place's own street.
      const tail = v === graph.ea[pe] ? partOf(graph, pe, 0, end.share) : partOf(graph, pe, 1, end.share);
      path.push(...tail.slice(1));
      m = best.m;
      s = best.s;
    } else {
      continue;
    }
    out.set(h.id, {
      miles: (m + h.at.off + end.off) / METERS_PER_MILE,
      minutes: s / 60,
      path: [h.point, ...path, place],
    });
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* Every home to one place                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Every home's route to one place, reading only the squares it needs. `load`
 * returns null for a square with no roads and THROWS when a square could not
 * be read, so a trip worked out on missing roads is never mistaken for an
 * answer (the caller stores what this returns).
 */
export const routeAll = async (
  load: LoadSquare,
  place: LatLon,
  homes: { id: string; point: LatLon }[]
): Promise<Map<string, RoadTrip>> => {
  const out = new Map<string, RoadTrip>();
  if (!inRoadBox(place)) return out;
  const cache = new Map<string, Square | null>();
  const read = async (keys: string[]): Promise<Map<string, Square>> => {
    const missing = keys.filter((k) => !cache.has(k));
    const got = await Promise.all(missing.map((k) => load(k)));
    missing.forEach((k, i) => cache.set(k, got[i]));
    const squares = new Map<string, Square>();
    for (const k of keys) {
      const sq = cache.get(k);
      if (sq) squares.set(k, sq);
    }
    return squares;
  };
  const run = async (keys: string[], group: { id: string; point: LatLon }[]) => {
    const graph = buildGraph(await read(keys));
    for (const [id, trip] of tripsTo(graph, place, group)) out.set(id, trip);
  };

  const inside = homes.filter((h) => inRoadBox(h.point));

  // Homes near enough are routed together on the squares they share.
  const near = inside
    .map((h) => ({ h, plan: squaresForTrip(h.point, place) }))
    .filter((x) => !x.plan.major)
    .sort((x, y) => metersBetween(x.h.point, place) - metersBetween(y.h.point, place));
  let keys = new Set<string>();
  let group: { id: string; point: LatLon }[] = [];
  for (const { h, plan } of near) {
    const union = new Set([...keys, ...plan.keys]);
    if (group.length > 0 && union.size > GROUP_MAX) {
      await run([...keys], group);
      keys = new Set(plan.keys);
      group = [h];
    } else {
      keys = union;
      group.push(h);
    }
  }
  if (group.length > 0) await run([...keys], group);

  // Then each home still without a route: a wider margin, then the big roads.
  for (const h of inside) {
    if (out.has(h.id)) continue;
    const wider = squaresForTrip(h.point, place, 3);
    if (!wider.major) await run(wider.keys, [h]);
    if (out.has(h.id)) continue;
    await run([...new Set([...range(h.point, h.point, 1), ...range(place, place, 1)]), 'major'], [h]);
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* The line on the map                                                         */
/* -------------------------------------------------------------------------- */

/** Douglas-Peucker in meters on a local flat projection. */
export const simplifyPath = (points: LatLon[], tolerance = 10): LatLon[] => {
  if (points.length < 3) return points;
  const kx = Math.cos(rad(points[0].lat)) * 111320;
  const ky = 110574;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop() as [number, number];
    const x1 = points[i].lon * kx;
    const y1 = points[i].lat * ky;
    const dx = points[j].lon * kx - x1;
    const dy = points[j].lat * ky - y1;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let m = i + 1; m < j; m++) {
      const px = points[m].lon * kx - x1;
      const py = points[m].lat * ky - y1;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > worst) {
        worst = d;
        at = m;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
};

/** Google's encoded polyline at five decimals, the format decodePolyline in src/lib/picks.ts reads. */
export const encodePolyline = (points: LatLon[]): string => {
  let out = '';
  let lastLat = 0;
  let lastLon = 0;
  const put = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lon = Math.round(p.lon * 1e5);
    put(lat - lastLat);
    put(lon - lastLon);
    lastLat = lat;
    lastLon = lon;
  }
  return out;
};
