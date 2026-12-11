"""Massachusetts' roads, stored on the site so /picks can give road miles and draw the route.

    docker run --rm -v "$PWD":/w -w /w python:3.12-slim \
      sh -c "pip install -q duckdb==1.1.3 && python -I scripts/sync-roads.py"

Kevin asked on 2026-12-10 for something that works out "the route and the
miles to get from one place to another", because a straight line is not good
enough, and for the results to be kept so they can be analysed. Google's terms
forbid keeping its results, the free plans of the route services that allow
keeping them forbid business use, and the OpenStreetMap routing servers are
volunteers' demos. So the site routes on roads it stores itself: this reads
the Overture Maps Foundation's transportation data (OpenStreetMap's roads,
ODbL) and writes the drivable network into one file per map square under
public/data/roads/t/, plus the big roads alone in major.json for long trips.
The router is supabase/functions/_shared/roads.ts.

What is kept, and what is not:
  - Drivable classes only. Service roads (driveways, parking aisles), paths and
    roads Overture could not classify are left out; a home or a place snaps to
    the nearest street, and the few feet in between are added as a straight line.
  - One-way rules are kept. Turn bans (`prohibited_transitions`) are NOT: the
    router may take a left that is not allowed, which changes the miles little.
  - A road closed to cars is left out. A private way or a destination-only road
    is kept but marked, and the router makes it slow, so it is used to reach a
    home on it and not as a shortcut.
  - The time on each road is free-flow, from its speed limit or its class. It is
    kept for analysis; the page shows miles, not times (Kevin chose Google's own
    times over a time with no traffic in it, 2026-12-09).

A node is identified by its position in millionths of a degree, so squares join
where their roads meet and a square whose roads did not change is written
byte for byte as before: git grows only by what changed. The release is in
index.json alone for the same reason.

The GitHub Action (.github/workflows/roads.yml) runs this quarterly. A release
already written is not written again without --force, and a result under
MIN_MILES or over MAX_BYTES is refused rather than written.

    --from DIR   read seg.parquet and con.parquet saved from Overture earlier,
                 instead of reading S3 (for working on this script)
"""
import json
import math
import os
import struct
import sys
from datetime import datetime, timezone

import duckdb

OUT = os.path.join('public', 'data', 'roads')
SQUARES = os.path.join(OUT, 't')
BUCKET = 's3://overturemaps-us-west-2/release'

# The restaurants' box: Massachusetts and a margin across each border, so a home
# in Salem, NH or Pawtucket still gets a route. ROAD_BOX in roads.ts says the same.
LAT0, LAT1 = 41.18, 42.95
LON0, LON1 = -73.55, -69.85

# A square is 1/20 of a degree, as the restaurants' are. TILE in roads.ts must agree.
TILE = 20

CLASSES = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street')

# Free-flow km/h by class, from OSRM's car profile, which is what the routes are
# checked against. A posted limit is used instead when Overture has one, at 80%
# of it, as that profile does.
SPEED = {
    'motorway': 90, 'trunk': 85, 'primary': 65, 'secondary': 55, 'tertiary': 40,
    'unclassified': 25, 'residential': 25, 'living_street': 10,
}
LINK_SPEED = {'motorway': 45, 'trunk': 40, 'primary': 30, 'secondary': 25, 'tertiary': 25}
POSTED_SHARE = 0.8

# Edge flags. roads.ts reads the same bits.
F_ONEWAY = 1      # driven from its first node to its second only
F_NOSNAP = 2      # a motorway or a ramp: a trip cannot start or end on it
F_MAJOR = 4       # motorway, trunk, primary and their ramps: also in major.json
F_RESTRICTED = 8  # a private way or destination-only: slow, so not a shortcut
MAJOR = ('motorway', 'trunk', 'primary')

CAR = {'vehicle', 'motor_vehicle', 'car'}

# Merging stops at this length, so one long country road is not copied into
# every square it passes through.
MAX_EDGE_M = 2000
# Shapes are simplified to within this many meters: a route drawn on a map.
SIMPLIFY_M = 4.0

MIN_MILES = 60000
MAX_BYTES = 70 * 1024 * 1024

R = 6371008.8


def latest_release(con):
    rows = con.execute(
        f"SELECT DISTINCT regexp_extract(file, 'release/([^/]+)/', 1) FROM glob('{BUCKET}/*/theme=transportation/type=segment/*')"
    ).fetchall()
    releases = sorted(r[0] for r in rows if r[0])
    if not releases:
        sys.exit('No Overture release found.')
    return releases[-1]


def meters(a, b):
    """Great-circle meters between two (lat, lon)."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(min(1.0, math.sqrt(h)))


def line_points(wkb):
    """(lat, lon) points of a WKB LineString."""
    order = '<' if wkb[0] == 1 else '>'
    kind = struct.unpack_from(order + 'I', wkb, 1)[0]
    if kind % 1000 != 2:
        return []
    n = struct.unpack_from(order + 'I', wkb, 5)[0]
    xy = struct.unpack_from(order + f'{2 * n}d', wkb, 9)
    return [(xy[i + 1], xy[i]) for i in range(0, 2 * n, 2)]


def covers(rule, mid):
    between = rule.get('between')
    return not between or between[0] <= mid <= between[1]


def for_cars(when):
    modes = (when or {}).get('mode')
    return not modes or bool(CAR & set(modes))


def plain(when):
    """A rule with no condition but a mode or a heading."""
    w = when or {}
    return not (w.get('during') or w.get('using') or w.get('recognized') or w.get('vehicle'))


def access(rules, mid):
    """(forward, backward, restricted) for a car on the part of a segment around `mid`.

    Measured on the box, 2026-12-11: `denied` with heading `backward` is how a
    one-way is written (75,000 of them); `denied` with no heading closes a road;
    `allowed` recognised `as_private`, or `using` at_destination / as_customer, is
    a private or destination-only way. Rules for trucks, bicycles and feet, and
    any rule limited to certain hours or vehicle sizes, are not about a car.
    An allowance lifts only a denial of the same reach: "allowed" for everyone
    beside "denied backward" is a one-way open to all, not a two-way street.
    """
    deny_all = deny_fwd = deny_bwd = False
    allow_all = allow_fwd = allow_bwd = False
    open_to_all = limited = False
    for rule in rules or ():
        if not covers(rule, mid):
            continue
        when = rule.get('when') or {}
        if not for_cars(when):
            continue
        kind, heading = rule.get('access_type'), when.get('heading')
        if kind == 'denied':
            if not plain(when):
                continue
            if heading == 'forward':
                deny_fwd = True
            elif heading == 'backward':
                deny_bwd = True
            else:
                deny_all = True
        elif kind in ('allowed', 'designated'):
            if not plain(when):
                # "Allowed as private", "allowed at destination": who may drive it.
                if when.get('recognized') or when.get('using'):
                    limited = True
                continue
            explicit = bool(CAR & set(when.get('mode') or ()))
            if heading == 'forward':
                allow_fwd = explicit
            elif heading == 'backward':
                allow_bwd = explicit
            else:
                allow_all = allow_all or explicit
                open_to_all = True
    closed = deny_all and not allow_all
    forward = not closed and not (deny_fwd and not allow_fwd)
    backward = not closed and not (deny_bwd and not allow_bwd)
    return forward, backward, limited and not open_to_all


def posted_kmh(limits, mid):
    for limit in limits or ():
        if limit.get('when') or not covers(limit, mid):
            continue
        top = limit.get('max_speed') or {}
        value, unit = top.get('value'), top.get('unit')
        if not value:
            continue
        return value * 1.609344 if unit == 'mph' else float(value)
    return None


def flagged(flags, mid, name):
    for flag in flags or ():
        if name in (flag.get('values') or ()) and covers(flag, mid):
            return True
    return False


def simplify(points, tolerance=SIMPLIFY_M):
    """Douglas-Peucker on (lat, lon), in meters on a local flat projection."""
    if len(points) < 3:
        return points
    k = math.cos(math.radians(points[0][0]))
    xy = [(p[1] * 111320.0 * k, p[0] * 110574.0) for p in points]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = xy[i], xy[j]
        dx, dy = x2 - x1, y2 - y1
        length2 = dx * dx + dy * dy
        worst, at = -1.0, -1
        for m in range(i + 1, j):
            px, py = xy[m]
            if length2 == 0:
                d = math.hypot(px - x1, py - y1)
            else:
                t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / length2))
                d = math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
            if d > worst:
                worst, at = d, m
        if worst > tolerance:
            keep[at] = True
            stack.append((i, at))
            stack.append((at, j))
    return [p for p, kept in zip(points, keep) if kept]


def squares_of(points):
    """Every square a shape passes through, sampled finely enough not to skip one."""
    out = set()
    for a, b in zip(points, points[1:]):
        steps = max(1, int(max(abs(b[0] - a[0]), abs(b[1] - a[1])) / 0.01) + 1)
        for s in range(steps + 1):
            t = s / steps
            lat, lon = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            out.add(f'{math.floor(lat * TILE)}_{math.floor(lon * TILE)}')
    if len(points) == 1:
        out.add(f'{math.floor(points[0][0] * TILE)}_{math.floor(points[0][1] * TILE)}')
    return out


def read(con, source, release):
    if source:
        segs = f"'{os.path.join(source, 'seg.parquet')}'"
        cons = f"'{os.path.join(source, 'con.parquet')}'"
        where_box = ''
    else:
        segs = f"read_parquet('{BUCKET}/{release}/theme=transportation/type=segment/*', hive_partitioning = 1)"
        cons = f"read_parquet('{BUCKET}/{release}/theme=transportation/type=connector/*', hive_partitioning = 1)"
        where_box = f"""AND bbox.xmin > {LON0} AND bbox.xmax < {LON1} AND bbox.ymin > {LAT0} AND bbox.ymax < {LAT1}"""
    classes = ', '.join(f"'{c}'" for c in CLASSES)
    con.execute(
        f"""
        CREATE TEMP TABLE seg AS
        SELECT id, class, subclass, connectors, access_restrictions, speed_limits, road_flags,
               ST_AsWKB(geometry) AS geometry
          FROM {segs}
         WHERE {'TRUE' if source else "subtype = 'road'"} AND class IN ({classes}) {where_box}
        """
    )
    con.execute(
        f"""
        CREATE TEMP TABLE used AS SELECT DISTINCT unnest(connectors).connector_id AS id FROM seg
        """
    )
    if source:
        points = con.execute(f'SELECT c.id, c.lat, c.lon FROM {cons} c JOIN used USING (id)').fetchall()
    else:
        points = con.execute(
            f"""
            SELECT c.id, ST_Y(c.geometry), ST_X(c.geometry)
              FROM {cons} c JOIN used USING (id)
             WHERE bbox.xmin > {LON0 - 0.01} AND bbox.xmax < {LON1 + 0.01}
               AND bbox.ymin > {LAT0 - 0.01} AND bbox.ymax < {LAT1 + 0.01}
            """
        ).fetchall()
    where = {cid: (lat, lon) for cid, lat, lon in points}
    rows = con.execute(
        'SELECT id, class, subclass, connectors, access_restrictions, speed_limits, road_flags, geometry FROM seg ORDER BY id'
    ).fetchall()
    return rows, where


def pieces_of(rows, where):
    """Each segment cut at its connectors: (a, b, shape, meters, seconds, flags).

    `a` and `b` are connector ids; a one-way runs from a to b. A piece open in
    neither direction, closed or under construction, is left out.
    """
    out = []
    for _id, cls, subclass, connectors, rules, limits, flags, wkb in rows:
        points = line_points(bytes(wkb))
        if len(points) < 2 or not connectors or len(connectors) < 2:
            continue
        cumulative = [0.0]
        for p, q in zip(points, points[1:]):
            cumulative.append(cumulative[-1] + meters(p, q))
        total = cumulative[-1]
        if total <= 0:
            continue
        stops = sorted((c['at'], c['connector_id']) for c in connectors if c['connector_id'] in where)
        link = subclass == 'link' or any('is_link' in (f.get('values') or ()) for f in flags or ())
        for (at1, c1), (at2, c2) in zip(stops, stops[1:]):
            if c1 == c2 or at2 <= at1:
                continue
            mid = (at1 + at2) / 2
            if flagged(flags, mid, 'is_under_construction') or flagged(flags, mid, 'is_abandoned'):
                continue
            forward, backward, restricted = access(rules, mid)
            if not forward and not backward:
                continue
            lo, hi = at1 * total, at2 * total
            inner = [points[i] for i in range(1, len(points) - 1) if lo + 0.5 < cumulative[i] < hi - 0.5]
            shape = [where[c1], *inner, where[c2]]
            length = sum(meters(p, q) for p, q in zip(shape, shape[1:]))
            if length <= 0:
                continue
            posted = posted_kmh(limits, mid)
            kmh = posted * POSTED_SHARE if posted else (LINK_SPEED.get(cls, 25) if link else SPEED[cls])
            bits = 0
            if cls == 'motorway' or link:
                bits |= F_NOSNAP
            if cls in MAJOR:
                bits |= F_MAJOR
            if restricted:
                bits |= F_RESTRICTED
            seconds = length / (kmh / 3.6)
            if forward and backward:
                out.append((c1, c2, shape, length, seconds, bits))
            elif forward:
                out.append((c1, c2, shape, length, seconds, bits | F_ONEWAY))
            else:
                out.append((c2, c1, shape[::-1], length, seconds, bits | F_ONEWAY))
    return out


def merge(pieces):
    """Joins pieces end to end through nodes where nothing else meets.

    A node is merged through when exactly two pieces meet there with the same
    flags and the same sense: both two-way, or one-way with one arriving and one
    leaving. Every other node is kept, and so is any node where a chain reaches
    MAX_EDGE_M.
    """
    at = {}
    for i, (a, b, *_rest) in enumerate(pieces):
        at.setdefault(a, []).append(i)
        at.setdefault(b, []).append(i)

    def through(node):
        ids = at[node]
        if len(ids) != 2 or ids[0] == ids[1]:
            return False
        p, q = pieces[ids[0]], pieces[ids[1]]
        if p[5] != q[5] or p[0] == p[1] or q[0] == q[1]:
            return False
        if p[5] & F_ONEWAY:
            return (p[1] == node) != (q[1] == node)
        return True

    kept = {node for node in at if not through(node)}
    used = [False] * len(pieces)
    edges = []

    def walk(start_piece, start_node):
        """Follows a chain from `start_node` along `start_piece` to a kept node."""
        shape, length, seconds = [], 0.0, 0.0
        node, i = start_node, start_piece
        bits = pieces[i][5]
        while True:
            used[i] = True
            a, b, s, m, t, _ = pieces[i]
            part = s if a == node else s[::-1]
            shape.extend(part if not shape else part[1:])
            length += m
            seconds += t
            node = b if a == node else a
            if node in kept or length >= MAX_EDGE_M:
                kept.add(node)
                return node, shape, length, seconds, bits
            nxt = [j for j in at[node] if j != i]
            if not nxt or used[nxt[0]]:
                kept.add(node)
                return node, shape, length, seconds, bits
            i = nxt[0]

    for i, (a, b, *_rest) in enumerate(pieces):
        if used[i]:
            continue
        if a in kept:
            start = a
        elif b in kept:
            start = b
        else:
            # Somewhere in the middle of a chain: wait for it to be reached from
            # a kept end. A loop with no kept node at all is broken at `a`.
            continue
        end, shape, length, seconds, bits = walk(i, start)
        first = pieces[i]
        if bits & F_ONEWAY and first[0] != start:
            # Walked against the one-way: turn it round.
            start, end, shape = end, start, shape[::-1]
        edges.append((start, end, shape, length, seconds, bits))

    for i, (a, _b, *_rest) in enumerate(pieces):
        if used[i]:
            continue
        kept.add(a)
        end, shape, length, seconds, bits = walk(i, a)
        edges.append((a, end, shape, length, seconds, bits))
    return edges


def node_keys(edges, where):
    """Each node's position in millionths of a degree, unique among the nodes."""
    taken = {}
    key = {}
    for cid in sorted({e[0] for e in edges} | {e[1] for e in edges}):
        lat, lon = where[cid]
        k = (round(lat * 1e6), round(lon * 1e6))
        while k in taken:
            # Two different junctions within a tenth of a meter: move one, or
            # squares would join roads that do not meet.
            k = (k[0], k[1] + 1)
        taken[k] = cid
        key[cid] = k
    return key


def write_square(path, edges):
    """One square: its nodes, then its edges, all as flat number lists.

    n   lat, lon of each node, in millionths of a degree
    e   a, b, meters, tenths of a second, flags: per edge, a and b indexing n
    k   how many shape points lie between a and b, per edge
    g   those points, as steps in hundred-thousandths of a degree from a
    """
    nodes = sorted({e[0] for e in edges} | {e[1] for e in edges})
    index = {n: i for i, n in enumerate(nodes)}
    flat_n = [v for n in nodes for v in n]
    flat_e, counts, geometry = [], [], []
    for a, b, inner, m, ds, bits in sorted(edges):
        flat_e.extend((index[a], index[b], m, ds, bits))
        counts.append(len(inner))
        prev = (round(a[0] / 10), round(a[1] / 10))
        for lat, lon in inner:
            here = (round(lat * 1e5), round(lon * 1e5))
            geometry.extend((here[0] - prev[0], here[1] - prev[1]))
            prev = here
    body = json.dumps({'v': 1, 'n': flat_n, 'e': flat_e, 'k': counts, 'g': geometry}, separators=(',', ':'))
    if os.path.exists(path):
        with open(path) as f:
            if f.read() == body:
                return len(body)
    with open(path, 'w') as f:
        f.write(body)
    return len(body)


def main():
    force = '--force' in sys.argv
    source = sys.argv[sys.argv.index('--from') + 1] if '--from' in sys.argv else None
    con = duckdb.connect()
    con.execute('INSTALL spatial; LOAD spatial;')
    if source:
        release = os.environ.get('RELEASE', 'local')
    else:
        con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        release = latest_release(con)

    index_path = os.path.join(OUT, 'index.json')
    if os.path.exists(index_path) and not force:
        with open(index_path) as f:
            if json.load(f).get('release') == release:
                print(f'Already have {release}.')
                return

    rows, where = read(con, source, release)
    pieces = pieces_of(rows, where)
    del rows
    edges = merge(pieces)
    del pieces
    keys = node_keys(edges, where)

    squares, major, total_m = {}, [], 0.0
    for a, b, shape, length, seconds, bits in edges:
        total_m += length
        shape = simplify(shape)
        record = (keys[a], keys[b], shape[1:-1], max(1, round(length)), max(1, round(seconds * 10)), bits)
        for sq in squares_of(shape):
            squares.setdefault(sq, []).append(record)
        if bits & F_MAJOR:
            major.append(record)

    miles = total_m / 1609.344
    if miles < MIN_MILES:
        sys.exit(f'Only {miles:.0f} miles of road in {release}; expected at least {MIN_MILES}. Nothing written.')

    os.makedirs(SQUARES, exist_ok=True)
    written, size = set(), 0
    for sq, items in sorted(squares.items()):
        name = f'{sq}.json'
        size += write_square(os.path.join(SQUARES, name), items)
        written.add(name)
    size += write_square(os.path.join(OUT, 'major.json'), major)
    if size > MAX_BYTES:
        sys.exit(f'{size / 1e6:.0f} MB of roads is more than expected; check the release before keeping it.')
    for old in os.listdir(SQUARES):
        if old.endswith('.json') and old not in written:
            os.remove(os.path.join(SQUARES, old))

    with open(index_path, 'w') as f:
        json.dump(
            {
                'release': release,
                'written': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
                'squares': len(squares),
                'edges': len(edges),
                'miles': round(miles),
                'bytes': size,
                'source': 'Overture Maps Foundation, transportation theme (OpenStreetMap)',
                'licence': 'ODbL-1.0; see NOTICE.md',
            },
            f,
            indent=2,
        )
        f.write('\n')
    print(f'{release}: {len(edges)} roads, {miles:.0f} miles, in {len(squares)} squares, {size / 1e6:.1f} MB.')


if __name__ == '__main__':
    main()
