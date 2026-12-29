#!/usr/bin/env python3
"""Build map-data/motion-<city>-schedule.json, the timetable the live train map runs on.

    python3 gen-train-motion.py              every city
    python3 gen-train-motion.py nyc dc       just those

The -schedule.json ending is what gets these committed by the twice-weekly
refresh job (.github/workflows/schedule-refresh.yml); do not rename them.

trains.html draws every train in a city moving along its real track. To do that
it needs, for each trip, WHERE along the track it is at any second. So this
packs an agency's GTFS into:

    shapes     the track, as encoded polylines
    patterns   one stopping pattern: which shape, which stops, and how many
               metres along the shape each stop sits
    timings    seconds from the first departure to each stop. Thousands of
               trips share a few hundred of these, which is why a whole city
               fits in well under a megabyte gzipped.
    trips      [service, pattern, timing, start times]

These bundles are separate from the *-schedule.json ones on purpose. Those are
cut to the stops a board shows; this map needs every train end to end.

A stop is placed on its shape by dynamic programming, not nearest-point: a line
that loops or doubles back passes some stations twice, and nearest-point sends
the train backwards. Where a feed's shape does not pass a stop at all, another
shape of the same route is tried, and failing that the trip runs straight
between stops (counted and printed, never silent).
"""
import argparse, collections, concurrent.futures, csv, datetime as dt, io, json, math, os, re
import subprocess, sys, tempfile, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FEEDS = json.loads((HERE / 'map-data/feeds.json').read_text())['feeds']
HORIZON = 75                      # days of service calendar to carry
OFF_TRACK_M = 400                 # a stop further than this is not on the shape

# live: how train-map.js gets real times for the system (see SOURCES there).
CITIES = {
    'nyc': {'name': 'New York', 'tz': 'America/New_York', 'view': [-73.965, 40.735, 11.3], 'systems': [
        {'id': 'mta', 'name': 'Subway', 'live': 'mta'},
        {'id': 'lirr', 'name': 'LIRR', 'live': 'lirr'},
        {'id': 'mnr', 'name': 'Metro-North', 'live': 'mnr'},
        {'id': 'path', 'name': 'PATH'},
        {'id': 'njtrail', 'name': 'NJ Transit'}]},
    'dc': {'name': 'Washington DC', 'tz': 'America/New_York', 'view': [-77.045, 38.905, 11.2], 'systems': [
        {'id': 'wmatarail', 'name': 'Metrorail', 'live': 'wmata'},
        {'id': 'marc', 'name': 'MARC'},
        {'id': 'vre', 'name': 'VRE', 'network': 'dc'}]},
    'philadelphia': {'name': 'Philadelphia', 'tz': 'America/New_York', 'view': [-75.17, 39.965, 11.3], 'systems': [
        {'id': 'septa-rail', 'feed': 'septa', 'inner': 'google_rail.zip', 'name': 'Regional Rail', 'live': 'septa', 'numbers': True},
        {'id': 'septa-metro', 'feed': 'septa', 'inner': 'google_bus.zip', 'name': 'SEPTA Metro'},
        {'id': 'patco', 'name': 'PATCO'}]},
    'boston': {'name': 'Boston', 'tz': 'America/New_York', 'view': [-71.075, 42.355, 11.6], 'systems': [
        {'id': 'mbta', 'name': 'MBTA', 'live': 'mbta'}]},
    'chicago': {'name': 'Chicago', 'tz': 'America/Chicago', 'view': [-87.66, 41.885, 11.0], 'systems': [
        {'id': 'cta', 'name': "CTA 'L'", 'live': 'cta'},
        {'id': 'metra', 'name': 'Metra'}]},
    'sanfrancisco': {'name': 'San Francisco', 'tz': 'America/Los_Angeles', 'view': [-122.35, 37.78, 10.7], 'systems': [
        {'id': 'bart', 'name': 'BART'},
        {'id': 'muni', 'name': 'Muni'},
        {'id': 'caltrain', 'name': 'Caltrain'}]},
    'losangeles': {'name': 'Los Angeles', 'tz': 'America/Los_Angeles', 'view': [-118.25, 34.03, 10.4], 'systems': [
        {'id': 'larail', 'name': 'LA Metro Rail'},
        {'id': 'metrolink', 'name': 'Metrolink'}]},
}
WMATA_URL = 'https://api.wmata.com/gtfs/rail-gtfs-static.zip'
DEFAULT_COLOR = {'rail': '#8562bd', 'metro': '#147bc1', 'tram': '#169879'}


def rows(z, name):
    path = next((n for n in z.namelist() if n.rsplit('/', 1)[-1] == name), None)
    if path is None:
        return iter(())
    # strip every value: Metra pads its columns with spaces on both sides
    reader = csv.DictReader(io.TextIOWrapper(z.open(path), encoding='utf-8-sig'), skipinitialspace=True)
    return ({(k or '').strip(): (v or '').strip() if isinstance(v, str) else '' for k, v in r.items()} for r in reader)


def mode(r):
    n = int(r.get('route_type') or 3)
    if n in (0, 5, 7) or 900 <= n < 1000: return 'tram'
    if n == 1 or 400 <= n < 500: return 'metro'
    if n == 2 or 100 <= n < 200: return 'rail'
    return None


def secs(s):
    if not s: return None
    h, m, x = s.split(':')
    return int(h) * 3600 + int(m) * 60 + int(x)


def simplify(points, tolerance=0.00003):
    if len(points) < 3: return points
    keep = {0, len(points) - 1}; todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop(); x, y = points[a]
        dx = points[b][0] - x; dy = points[b][1] - y; den = dx * dx + dy * dy
        far = tolerance * tolerance; idx = None
        for i in range(a + 1, b):
            t = max(0, min(1, ((points[i][0] - x) * dx + (points[i][1] - y) * dy) / den)) if den else 0
            d = (points[i][0] - x - t * dx) ** 2 + (points[i][1] - y - t * dy) ** 2
            if d > far: far = d; idx = i
        if idx is not None:
            keep.add(idx); todo += [(a, idx), (idx, b)]
    return [points[i] for i in sorted(keep)]


def encode(points):
    """Google encoded polyline, 1e5, lat then lon."""
    out = []; pa = po = 0
    for lon, lat in points:
        a = round(lat * 1e5); o = round(lon * 1e5)
        for v in (a - pa, o - po):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63)); v >>= 5
            out.append(chr(v + 63))
        pa, po = a, o
    return ''.join(out)


class Track:
    def __init__(self, points):
        # snap to what the encoding will carry, so metres agree with the browser
        self.pts = [(round(x, 5), round(y, 5)) for x, y in points]
        lat = self.pts[len(self.pts) // 2][1]
        self.kx = 111320 * math.cos(math.radians(lat)); self.ky = 110540
        self.xy = [(x * self.kx, y * self.ky) for x, y in self.pts]
        self.cum = [0.0]
        for a, b in zip(self.xy, self.xy[1:]):
            self.cum.append(self.cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))

    def place(self, stops):
        """Metres along the track for each (lon,lat), never going backwards.
        Returns (distances, worst miss in metres)."""
        n = len(self.xy) - 1
        if n < 1 or self.cum[-1] < 1: return None, 1e9
        prev = None; back = []; hits = []
        for lon, lat in stops:
            px, py = lon * self.kx, lat * self.ky
            cost = [0.0] * n; at = [0.0] * n; off = [0.0] * n
            for i in range(n):
                ax, ay = self.xy[i]; bx, by = self.xy[i + 1]
                dx, dy = bx - ax, by - ay; den = dx * dx + dy * dy
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den)) if den else 0.0
                off[i] = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
                at[i] = self.cum[i] + t * math.sqrt(den)
            choice = [0] * n
            if prev is None:
                cost = off[:]
            else:
                best = 1e30; bi = 0
                for i in range(n):
                    if prev[i] < best: best = prev[i]; bi = i
                    # same segment as the last stop is only legal moving forward
                    if bi == i and hits[-1][0][i] > at[i] + 30:
                        cost[i] = off[i] + best + 1e7
                    else:
                        cost[i] = off[i] + best
                    choice[i] = bi
            back.append(choice); hits.append((at, off)); prev = cost
        i = min(range(n), key=lambda k: prev[k]); out = []; worst = 0
        for s in range(len(stops) - 1, -1, -1):
            out.append(hits[s][0][i]); worst = max(worst, hits[s][1][i]); i = back[s][i]
        out.reverse()
        for k in range(1, len(out)): out[k] = max(out[k], out[k - 1])
        return out, math.sqrt(worst)


def calendar(z, today):
    """({yyyymmdd: set(service ids)} from yesterday through the horizon, stale end date, early start date).

    PATH's official file ran out in June 2026 and has not been replaced, and the
    trains still run. When every date in a feed has passed, its final published
    week is repeated, weekday for weekday, and the end date is carried into the
    bundle so the map can say so. BART does the opposite: it replaces its file with
    the next timetable two weeks before that one starts. The gap is filled with the
    new timetable's first week, and its start date is carried the same way."""
    base = list(rows(z, 'calendar.txt')); names = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    days = {}; end = max((r['end_date'] for r in base), default='')
    stale = end if end and end < today.strftime('%Y%m%d') else ''
    if stale:
        last = dt.datetime.strptime(end, '%Y%m%d').date()
        week = [last - dt.timedelta(days=n) for n in range(7)]
        got = {d.weekday(): {r['service_id'] for r in base if r['start_date'] <= d.strftime('%Y%m%d') <= r['end_date'] and r.get(names[d.weekday()]) == '1'} for d in week}
        return {(today + dt.timedelta(days=n)).strftime('%Y%m%d'): got[(today + dt.timedelta(days=n)).weekday()] for n in range(-1, HORIZON)}, stale, ''
    for n in range(-1, HORIZON):
        d = today + dt.timedelta(days=n); key = d.strftime('%Y%m%d')
        days[key] = {r['service_id'] for r in base if r['start_date'] <= key <= r['end_date'] and r.get(names[d.weekday()]) == '1'}
    for r in rows(z, 'calendar_dates.txt'):
        if r['date'] in days:
            (days[r['date']].add if r['exception_type'] == '1' else days[r['date']].discard)(r['service_id'])
    begin = min((r['start_date'] for r in base), default=''); early = begin if begin > today.strftime('%Y%m%d') else ''
    if early:
        first = dt.datetime.strptime(early, '%Y%m%d').date()
        got = {d.weekday(): {r['service_id'] for r in base if r['start_date'] <= d.strftime('%Y%m%d') <= r['end_date'] and r.get(names[d.weekday()]) == '1'} for d in (first + dt.timedelta(days=n) for n in range(7))}
        for key in days:
            if key < early and not days[key]: days[key] = got[dt.datetime.strptime(key, '%Y%m%d').weekday()]
    return days, '', early


def build(system, z, today, log):
    routes = {r['route_id']: r for r in rows(z, 'routes.txt') if mode(r)}
    days, stale, early = calendar(z, today)
    used = set().union(*days.values()) if days else set()
    trips = {}
    for t in rows(z, 'trips.txt'):
        if t['route_id'] in routes and t['service_id'] in used: trips[t['trip_id']] = t
    if not trips: raise RuntimeError('no trips in the next %d days' % HORIZON)
    if any(f['trip_id'] in trips for f in rows(z, 'frequencies.txt')):
        log('  ! frequencies.txt applies to some trips and is not expanded')
    all_stops = {s['stop_id']: s for s in rows(z, 'stops.txt')}
    calls = collections.defaultdict(list)
    for s in rows(z, 'stop_times.txt'):
        if s['trip_id'] in trips:
            a = secs(s['arrival_time']); d = secs(s['departure_time'])
            calls[s['trip_id']].append((int(s['stop_sequence']), s['stop_id'], a if a is not None else d, d if d is not None else a))
    want = {t['shape_id'] for t in trips.values() if t.get('shape_id')}
    unlinked = any(not t.get('shape_id') for t in trips.values())   # Metrolink ships shapes no trip names
    raw = collections.defaultdict(list)
    for p in rows(z, 'shapes.txt'):
        if unlinked or p['shape_id'] in want:
            raw[p['shape_id']].append((int(float(p['shape_pt_sequence'])), float(p['shape_pt_lon']), float(p['shape_pt_lat'])))
    tracks = {}
    for sid, pts in raw.items():
        line = [(x, y) for _, x, y in sorted(pts)]
        line = [p for i, p in enumerate(line) if i == 0 or p != line[i - 1]]
        if len(line) > 1: tracks[sid] = Track(simplify(line))
    # VRE's feed now draws 89 km of railway with 13 points, station to station. The
    # board's own network map kept the real track, so that is tried first, each way.
    better = {}
    if system.get('network'):
        for f in json.loads((HERE / 'map-data' / ('network-%s.json' % system['network'])).read_text())['features']:
            fid, _, rid = f['properties'].get('id', '').partition(':')
            if fid != system['id'] or f['geometry']['type'] != 'MultiLineString': continue
            line = [tuple(p) for p in max(f['geometry']['coordinates'], key=len)]
            for tag, pts in (('fwd', line), ('rev', line[::-1])):
                tracks[(rid, tag)] = Track(simplify(pts)); better.setdefault(rid, []).append((rid, tag))
    by_route = collections.defaultdict(collections.Counter)
    for t in trips.values():
        if t.get('shape_id') in tracks: by_route[t['route_id']][t['shape_id']] += 1

    stations = []; station_ix = {}; alias = {}
    def station(stop_id):
        if stop_id in alias: return alias[stop_id]
        s = all_stops[stop_id]; p = all_stops.get(s.get('parent_station') or '', s)
        if p['stop_id'] not in station_ix:
            station_ix[p['stop_id']] = len(stations)
            stations.append([p['stop_name'], round(float(p['stop_lon']), 5), round(float(p['stop_lat']), 5)])
        alias[stop_id] = station_ix[p['stop_id']]
        return alias[stop_id]

    route_ids = []; shapes = []; shape_ix = {}; line_ix = {}; patterns = []; pat_ix = {}; timings = []; time_ix = {}
    groups = collections.defaultdict(list); placed = {}; straight = borrowed = 0
    def shape_index(key, track):
        if key not in shape_ix:                      # NJ Transit has a shape per trip pattern, mostly identical
            line = encode(track.pts)
            if line not in line_ix: line_ix[line] = len(shapes); shapes.append(line)
            shape_ix[key] = line_ix[line]
        return shape_ix[key]
    def fit(rid, sid, ids):
        nonlocal straight, borrowed
        key = (rid, sid, ids)
        if key in placed: return placed[key]
        pts = [(float(all_stops[i]['stop_lon']), float(all_stops[i]['stop_lat'])) for i in ids]
        for cand in better.get(rid, ()):
            d, worst = tracks[cand].place(pts)
            if worst < OFF_TRACK_M and d[-1] - d[0] > 100:
                placed[key] = (shape_index(cand, tracks[cand]), d); return placed[key]
        for n, cand in enumerate([sid] + [c for c, _ in by_route[rid].most_common(12) if c != sid]):
            if cand not in tracks: continue
            d, worst = tracks[cand].place(pts)
            if worst < OFF_TRACK_M and d[-1] - d[0] > 100:
                if n: borrowed += 1
                placed[key] = (shape_index(cand, tracks[cand]), d); return placed[key]
        if not by_route[rid]:
            best = min(((tracks[c].place(pts), c) for c in tracks), key=lambda x: x[0][1], default=None)
            if best and best[0][1] < OFF_TRACK_M and best[0][0][-1] - best[0][0][0] > 100:
                borrowed += 1; placed[key] = (shape_index(best[1], tracks[best[1]]), best[0][0]); return placed[key]
        straight += 1
        track = Track(pts); placed[key] = (shape_index(('straight', ids), track), track.cum)
        return placed[key]

    for tid, t in trips.items():
        c = sorted(calls.get(tid, ()))
        c = [x for x in c if x[1] in all_stops and all_stops[x[1]].get('stop_lat')]
        known = [i for i, x in enumerate(c) if x[2] is not None]
        if len(known) < 2: continue
        c = c[known[0]:known[-1] + 1]
        arr = [x[2] for x in c]; dep = [x[3] for x in c]
        for i in range(len(c)):                      # untimed stops sit evenly between timed ones
            if arr[i] is None:
                j = next(k for k in range(i, len(c)) if arr[k] is not None)
                arr[i] = dep[i] = round(dep[i - 1] + (arr[j] - dep[i - 1]) / (j - i + 1))
        ids = tuple(x[1] for x in c); rid = t['route_id']
        shape, dist = fit(rid, t.get('shape_id', ''), ids)
        if rid not in route_ids: route_ids.append(rid)
        pk = (rid, shape, tuple(station(i) for i in ids), t.get('trip_headsign') or all_stops[ids[-1]]['stop_name'])
        if pk not in pat_ix:
            pat_ix[pk] = len(patterns)
            patterns.append({'r': route_ids.index(rid), 'sh': shape, 'h': pk[3], 's': list(pk[2]), 'd': [round(x) for x in dist]})
        start = dep[0]; flat = [0]
        for i in range(1, len(c)): flat += [arr[i] - dep[i - 1], dep[i] - arr[i]]
        flat = tuple(flat[1:])                       # run, dwell, run, dwell ...
        if flat not in time_ix: time_ix[flat] = len(timings); timings.append(list(flat))
        num = ''
        if system.get('numbers'):
            m = re.search(r'(\d{3,4})', t.get('trip_short_name') or t.get('block_id') or '') or re.search(r'(\d{3,4})(?!.*\d{3})', tid)
            num = m.group(1) if m else ''
        groups[(t['service_id'], pat_ix[pk], time_ix[flat])].append((start, num))

    services = sorted({k[0] for k in groups}); six = {s: i for i, s in enumerate(services)}
    sets = []; set_ix = {}; cal = {}
    for day, active in days.items():
        k = tuple(sorted(six[s] for s in active if s in six))
        if not k: continue
        if k not in set_ix: set_ix[k] = len(sets); sets.append(list(k))
        cal[day] = set_ix[k]
    out_trips = []
    for (svc, p, tm), items in sorted(groups.items(), key=lambda x: (six[x[0][0]], x[0][1], x[0][2])):
        items.sort(); starts = [items[0][0]] + [b[0] - a[0] for a, b in zip(items, items[1:])]
        out_trips.append([six[svc], p, tm, starts] + ([[i[1] for i in items]] if system.get('numbers') else []))
    out_routes = []
    for rid in route_ids:
        r = routes[rid]; short = r.get('route_short_name', ''); long = r.get('route_long_name', '')
        if system['id'] == 'path': short = ''        # every PATH route is short-named "PATH"
        c = r.get('route_color', ''); tc = r.get('route_text_color', '')
        ok = lambda x: re.fullmatch('[0-9A-Fa-f]{6}', x or '')
        out_routes.append({'id': rid, 'ref': short or long or rid, 'name': long or short, 'mode': mode(r),
                           'color': '#' + c if ok(c) else DEFAULT_COLOR[mode(r)], 'text': '#' + tc if ok(tc) else ''})
    # Rail stops the browser may need to recognise in a live feed. Dead weight otherwise.
    ids = {}
    if system.get('live'):
        ids = {s: i for s, i in alias.items()}
        for s in all_stops.values():
            if s.get('parent_station') in station_ix: ids[s['stop_id']] = station_ix[s['parent_station']]
        ids.update(station_ix)
    fast = 0
    for g in out_trips:
        p, tm = patterns[g[1]], timings[g[2]]
        for i in range(1, len(p['d'])):
            if p['d'][i] - p['d'][i - 1] > 3000 and tm[2 * i - 2] and (p['d'][i] - p['d'][i - 1]) / tm[2 * i - 2] > 60: fast += 1; break
    log('  %-12s %3d routes %4d stations %4d shapes %5d patterns %5d timings %6d trips  to %s%s%s%s' % (
        system['id'], len(out_routes), len(stations), len(shapes), len(patterns), len(timings), sum(len(g[3]) for g in out_trips),
        max(cal), ('  STALE since ' + stale if stale else '') + '  borrowed %d' % borrowed if borrowed else ('  STALE since ' + stale if stale else ''), '  STRAIGHT %d' % straight if straight else '', '  too fast %d' % fast if fast else ''))
    return {'id': system['id'], 'name': system['name'], 'live': system.get('live', ''), 'stale': stale, 'early': early, 'routes': out_routes, 'stations': stations,
            'ids': ids, 'shapes': shapes, 'patterns': patterns, 'timings': timings, 'sets': sets, 'days': cal, 'trips': out_trips}


def download(feed, cache):
    out = cache / (feed + '.zip')
    if out.exists(): return out
    cmd = ['curl', '-L', '--fail', '--max-time', '300', '-sS', '-o', str(out)]
    if feed == 'wmatarail':
        key = os.environ.get('WMATA_KEY') or next(iter(re.findall(r'wmataKey:\s*"([0-9a-f]{32})"', (HERE / 'config.js').read_text())), '')
        cmd += ['-H', 'api_key: ' + key, WMATA_URL]
    else:
        cmd.append(FEEDS[feed]['url'])
    if subprocess.run(cmd).returncode:
        out.unlink(missing_ok=True); raise RuntimeError('download failed: ' + feed)
    return out


def build_city(city, cache, today):
    """Returns (log text, failures). Runs in its own process."""
    cfg = CITIES[city]; lines = [city]; systems = []; bad = 0
    target = HERE / 'map-data' / ('motion-%s-schedule.json' % city)
    old = {s['id']: s for s in json.loads(target.read_text())['systems']} if target.exists() else {}
    for s in cfg['systems']:
        try:
            with zipfile.ZipFile(download(s.get('feed', s['id']), cache)) as z:
                feed = zipfile.ZipFile(io.BytesIO(z.read(s['inner']))) if s.get('inner') else z
                systems.append(build(s, feed, today, lines.append))
        except Exception as e:
            # One agency's server being down must not take the others off the map.
            # Only a system with nothing to fall back on is a failure: a non-zero exit
            # here would stop the refresh job committing every other bundle.
            bad += s['id'] not in old; lines.append('  ERROR %s: %s%s' % (s['id'], e, ' (kept the previous copy)' if s['id'] in old else ''))
            if s['id'] in old: systems.append(old[s['id']])
    if systems:
        out = {'city': city, 'name': cfg['name'], 'tz': cfg['tz'], 'view': cfg['view'], 'generated': today.isoformat(), 'systems': systems}
        temp = target.with_suffix('.tmp'); temp.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':'))); temp.replace(target)
        lines.append('  wrote %s, %.1f MB' % (target.name, target.stat().st_size / 1e6))
    return '\n'.join(lines), bad


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('cities', nargs='*'); ap.add_argument('--cache', type=Path)
    args = ap.parse_args(); today = dt.date.today(); bad = 0
    with tempfile.TemporaryDirectory() as tmp:
        cache = args.cache or Path(tmp)
        # Each city uses its own feeds, so they can be built side by side. Four at
        # most: New York's stop times take a few hundred MB to hold.
        with concurrent.futures.ProcessPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as pool:
            for job in concurrent.futures.as_completed([pool.submit(build_city, c, cache, today) for c in args.cities or CITIES]):
                text, n = job.result(); print(text, flush=True); bad += n
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
