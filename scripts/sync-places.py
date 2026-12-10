"""Restaurants and cafés around Massachusetts, stored on the site for /picks.

    docker run --rm -v "$PWD":/w -w /w python:3.12-slim \
      sh -c "pip install -q duckdb==1.1.3 && python -I scripts/sync-places.py"

Kevin asked on 2026-12-09 for the page's restaurants to come from data we keep
ourselves rather than from Google, whose terms forbid keeping what it returns.
This reads the Overture Maps Foundation's open places data (Meta, Microsoft,
Foursquare and others, released monthly under licences that allow keeping and
sharing it, with attribution) and writes Massachusetts' restaurants and cafés
into small JSON files under public/data/places/dining/, one per map square, so
a client's page fetches only the squares around its homes.

Measured 2026-12-09 within half a mile, after the rules below: Newton Centre
38 (OpenStreetMap, which the page used before, had 15), Wendell St, Cambridge
92 (40, the most it was asked for), Needham Center 36 (19).

The GitHub Action (.github/workflows/places.yml) runs this monthly. A release
already written is not written again without --force. It refuses to write a
result smaller than MIN_PLACES, because a short answer is far more often a
changed schema or a failed read than restaurants closing.

Python because DuckDB is what reads Overture's files where they are published
(GeoParquet on S3, read in place, only the Massachusetts row groups); nothing
else here needs it, so it is not a dependency of the site.
"""
import json
import math
import os
import re
import sys
import unicodedata
from datetime import datetime, timezone

import duckdb

OUT = os.path.join('public', 'data', 'places', 'dining')
BUCKET = 's3://overturemaps-us-west-2/release'

# Massachusetts and a margin across each border, so a home in Attleboro counts
# the restaurants in Pawtucket and one in Methuen those in Salem, NH.
LAT0, LAT1 = 41.18, 42.95
LON0, LON1 = -73.55, -69.85

# Overture's own coarse categories. Bars, bakeries and food stores are left
# out: the page says "restaurants & cafés", and that is what is counted.
KINDS = {
    'restaurant': 'r',
    'fast_food_restaurant': 'f',
    'cafe': 'c',
    'coffee_shop': 'c',
}

# Overture scores how sure it is that a place exists; below this its records
# are mostly duplicates and long-closed businesses.
MIN_CONFIDENCE = 0.5

# A record must come from somewhere people look places up (Meta, Foursquare,
# Microsoft, AllThePlaces…), not only from BrightQuery's business registry.
# Measured 2026-12-09, a fifth of the restaurants around Newton and Cambridge
# were registry-only, and its confidence does not separate the good from the
# bad: "Tomolly, Inc. 401(k) Plan" and a biotech company scored 0.95 as
# restaurants, and Upstairs on the Square, closed since 2013, 0.92. Overture's
# own entries are on every record and say nothing about where it came from.
NOT_EVIDENCE = ('BrightQuery', 'Overture', 'Overture-signals')

# "Imperial Kitchen Inc" is Imperial Kitchen. Only the legal forms: "Co" and
# "Group" are part of names people use ("Boston Burger Co").
LEGAL_SUFFIX = re.compile(r'[\s,]+(inc|llc|l\.l\.c|corp|corporation|ltd)\.?$', re.IGNORECASE)

# A square is 1/20 of a degree: about 3.5 mi north to south and 2.6 mi east to
# west here. TILE in src/lib/storedPlaces.ts must say the same.
TILE = 20

MIN_PLACES = 8000


def latest_release(con):
    rows = con.execute(
        f"SELECT DISTINCT regexp_extract(file, 'release/([^/]+)/', 1) FROM glob('{BUCKET}/*/theme=places/type=place/*')"
    ).fetchall()
    releases = sorted(r[0] for r in rows if r[0])
    if not releases:
        sys.exit('No Overture release found.')
    return releases[-1]


def clean_name(name):
    name = ' '.join(name.split())
    while True:
        shorter = LEGAL_SUFFIX.sub('', name)
        if shorter == name or not shorter:
            return name
        name = shorter


def name_key(name):
    plain = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '', plain)


def main():
    force = '--force' in sys.argv
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    release = latest_release(con)

    index_path = os.path.join(OUT, 'index.json')
    if os.path.exists(index_path) and not force:
        with open(index_path) as f:
            if json.load(f).get('release') == release:
                print(f'Already have {release}.')
                return

    kinds = ', '.join(f"'{k}'" for k in KINDS)
    not_evidence = ', '.join(f"'{d}'" for d in NOT_EVIDENCE)
    rows = con.execute(
        f"""
        SELECT names.primary, basic_category, confidence,
               (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2
          FROM read_parquet('{BUCKET}/{release}/theme=places/type=place/*', hive_partitioning = 1)
         WHERE bbox.xmin > {LON0} AND bbox.xmax < {LON1}
           AND bbox.ymin > {LAT0} AND bbox.ymax < {LAT1}
           AND basic_category IN ({kinds})
           AND confidence >= {MIN_CONFIDENCE}
           AND coalesce(operating_status, 'open') = 'open'
           AND names.primary IS NOT NULL
           AND len(list_filter(sources, s -> s.dataset NOT IN ({not_evidence}))) > 0
        """
    ).fetchall()

    # The same business from two sources is one: same name within about 40 m.
    best = {}
    for name, cat, conf, lat, lon in rows:
        name = clean_name(name)
        if not name:
            continue
        key = (name_key(name), round(lat * 2500), round(lon * 2500))
        if key not in best or best[key][2] < conf:
            best[key] = (name, KINDS[cat], conf, lat, lon)

    places = sorted(best.values(), key=lambda p: (p[3], p[4]))
    if len(places) < MIN_PLACES:
        sys.exit(f'Only {len(places)} places in {release}; expected at least {MIN_PLACES}. Nothing written.')

    tiles = {}
    for name, kind, _, lat, lon in places:
        # The square is chosen from the position as written, or a place on an
        # edge (42.349998 written as 42.35) lands in the square beside its own.
        lat, lon = round(lat, 5), round(lon, 5)
        tiles.setdefault(f'{math.floor(lat * TILE)}_{math.floor(lon * TILE)}', []).append([name, kind, lat, lon])

    os.makedirs(OUT, exist_ok=True)
    written = set()
    for key, items in tiles.items():
        name = f'{key}.json'
        with open(os.path.join(OUT, name), 'w') as f:
            json.dump({'release': release, 'places': items}, f, ensure_ascii=False, separators=(',', ':'))
        written.add(name)
    for old in os.listdir(OUT):
        if old.endswith('.json') and old != 'index.json' and old not in written:
            os.remove(os.path.join(OUT, old))

    with open(index_path, 'w') as f:
        json.dump(
            {
                'release': release,
                'written': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
                'places': len(places),
                'tiles': len(tiles),
                'source': 'Overture Maps Foundation, places theme',
                'licence': 'CDLA-Permissive-2.0, with Apache-2.0 and CC0-1.0 sources; see ../NOTICE.md',
            },
            f,
            indent=2,
        )
        f.write('\n')
    print(f'{release}: {len(places)} restaurants and cafés in {len(tiles)} squares.')


if __name__ == '__main__':
    main()
