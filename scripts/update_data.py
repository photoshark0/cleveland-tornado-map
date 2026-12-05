#!/usr/bin/env python3
"""Rebuild data/*.json for the Cleveland, TN tornado map. Standard library only.

Sources
- NOAA Storm Prediction Center (SPC) severe weather database: newest *_actual_tornadoes.csv, *_wind.csv.zip, *_hail.csv.zip
- NWS Damage Assessment Toolkit (DAT): surveyed tornado paths (replace straight lines where they match)
- Iowa Environmental Mesonet (IEM): preliminary NWS local storm reports for years after the newest SPC year

Each dataset is only replaced when its new version downloads and passes basic checks; otherwise the old file is kept.
Run from the repository root:  python3 scripts/update_data.py
"""
import csv, io, json, math, os, re, sys, urllib.request, urllib.parse, zipfile
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

UA = 'cleveland-tornado-map (https://github.com/photoshark0/cleveland-tornado-map)'
C = (35.1595, -84.8766)                       # downtown Cleveland, TN
KX = 69.1 * math.cos(math.radians(C[0])); KY = 69.1
RADIUS = 40                                    # miles
NY = ZoneInfo('America/New_York'); UTC = timezone.utc
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
SPC = 'https://www.spc.noaa.gov/wcm/'
DAT = 'https://services.dat.noaa.gov/arcgis/rest/services/nws_damageassessmenttoolkit/DamageViewer/FeatureServer/1/query'
IEM = 'https://mesonet.agron.iastate.edu/geojson/lsr.php'
WFOS = 'MRX,FFC,HUN,OHX'
BBOX = (-85.60, 34.58, -84.15, 35.74)          # lon/lat box around the 40-mile circle

def get(url, tries=3, timeout=180):
    last = None
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # network hiccup or server timeout: retry
            last = e
    raise RuntimeError(f'download failed: {url}: {last}')

def xy(lat, lon): return ((lon - C[1]) * KX, (lat - C[0]) * KY)

def pdist(px, py, pts):
    P = [xy(a, b) for a, b in pts]
    if len(P) == 1: return math.hypot(px - P[0][0], py - P[0][1])
    best = 1e9
    for (ax, ay), (bx, by) in zip(P, P[1:]):
        dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        u = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L)) if L > 0 else 0
        best = min(best, math.hypot(px - (ax + u * dx), py - (ay + u * dy)))
    return best

def spc_local(date, time, tz):
    """SPC times are CST (tz 3) unless tz is 9 (GMT). Returns an aware datetime in US Eastern."""
    d = datetime.strptime(f'{date} {time}', '%Y-%m-%d %H:%M:%S')
    d = d.replace(tzinfo=UTC) if str(tz).strip() == '9' else (d + timedelta(hours=6)).replace(tzinfo=UTC)
    return d.astimezone(NY)

def fmt_time(t): return t.strftime('%I:%M %p').lstrip('0')

def write_json(name, obj):
    path = os.path.join(DATA, name)
    with open(path, 'w') as f: json.dump(obj, f, separators=(',', ':'))
    print('wrote', name)

def read_json(name, default=None):
    try:
        with open(os.path.join(DATA, name)) as f: return json.load(f)
    except Exception: return default

# ---------------------------------------------------------------- SPC file names
def spc_files():
    html = get(SPC).decode('utf-8', 'replace')
    def newest(pattern):
        found = [(int(m.group(2)), m.group(0)) for m in re.finditer(pattern, html)]
        if not found: raise RuntimeError(f'no SPC file matching {pattern}')
        return max(found)[1]
    return {
        'tor': newest(r'(\d{4})-(\d{4})_actual_tornadoes\.csv'),
        'wind': newest(r'(\d{4})-(\d{4})_wind\.csv\.zip'),
        'hail': newest(r'(\d{4})-(\d{4})_hail\.csv\.zip'),
    }

def spc_rows(name):
    raw = get(SPC + 'data/' + name)
    if name.endswith('.zip'):
        z = zipfile.ZipFile(io.BytesIO(raw)); raw = z.read([n for n in z.namelist() if n.endswith('.csv')][0])
    return list(csv.DictReader(io.StringIO(raw.decode('utf-8', 'replace'))))

# ---------------------------------------------------------------- tornadoes
def build_tornadoes(rows, dat_features, lsr_features, spc_last_year):
    recs = []
    for r in rows:
        try:
            slat, slon, elat, elon = float(r['slat']), float(r['slon']), float(r['elat']), float(r['elon'])
        except ValueError:
            continue
        pt = elat == 0
        if pt: elat, elon = slat, slon
        if min(math.hypot(*xy(slat, slon)), math.hypot(*xy(elat, elon))) > 90: continue
        t = spc_local(r['date'], r['time'], r['tz'])
        recs.append(dict(t=t, ld=t.strftime('%Y-%m-%d'), lt=fmt_time(t), yr=int(r['yr']), st=r['st'], m=int(r['mag']), f=int(r['fat']), i=int(r['inj']),
                         len=float(r['len']), w=int(float(r['wid'])), pts=[[slat, slon]] if pt else [[slat, slon], [elat, elon]], pt=pt, segs=1))
    recs.sort(key=lambda o: o['t'])
    # join contiguous state segments of one tornado
    merged, used = [], set()
    for i, a in enumerate(recs):
        if i in used: continue
        cur = dict(a); cur['pts'] = list(a['pts'])
        while True:
            end, nxt = cur['pts'][-1], None
            for j in range(i + 1, len(recs)):
                b = recs[j]
                if j in used or b['pt'] or cur['pt']: continue
                if (b['t'] - cur['t']).total_seconds() > 5400: break
                if abs(b['pts'][0][0] - end[0]) < 0.006 and abs(b['pts'][0][1] - end[1]) < 0.006:
                    nxt = j; break
            if nxt is None: break
            b = recs[nxt]; used.add(nxt)
            cur['pts'] += b['pts'][1:]; cur['m'] = max(cur['m'], b['m']); cur['f'] += b['f']; cur['i'] += b['i']
            cur['len'] += b['len']; cur['w'] = max(cur['w'], b['w']); cur['segs'] += 1
        merged.append(cur)
    T = [o for o in merged if pdist(0, 0, o['pts']) <= RADIUS]
    # NWS surveyed paths
    n_match, n_added = 0, 0
    for f in dat_features:
        p, g = f['properties'], f['geometry']
        if not g: continue
        cs = g['coordinates'] if g['type'] == 'LineString' else [c for part in g['coordinates'] for c in part]
        pts = [[round(la, 5), round(lo, 5)] for lo, la in cs]
        if len(pts) < 2 or pdist(0, 0, pts) > RADIUS: continue
        t = datetime.fromtimestamp(p['starttime'] / 1000, tz=UTC).astimezone(NY)
        sx, sy = xy(p['startlat'], p['startlon'])
        cand = [o for o in T if abs((datetime.strptime(o['ld'], '%Y-%m-%d') - datetime.strptime(t.strftime('%Y-%m-%d'), '%Y-%m-%d')).days) <= 1
                and math.hypot(sx - xy(*o['pts'][0])[0], sy - xy(*o['pts'][0])[1]) <= 3]
        if cand:
            o = min(cand, key=lambda o: math.hypot(sx - xy(*o['pts'][0])[0], sy - xy(*o['pts'][0])[1]))
            o['path'] = pts; o['pt'] = False; n_match += 1
        elif t.year > spc_last_year:   # newer than the official record: add as preliminary
            efn = p.get('efnum')
            T.append(dict(t=t, ld=t.strftime('%Y-%m-%d'), lt=fmt_time(t), yr=t.year, st='', m=int(efn) if efn is not None else -1,
                          f=int(p.get('fatalities') or 0), i=int(p.get('injuries') or 0), len=float(p.get('length') or 0),
                          w=int(max(0, p.get('width') or 0)), pts=[pts[0], pts[-1]], path=pts, pt=False, segs=1, prelim=True))
            n_added += 1
    # preliminary tornado reports with no survey path yet
    n_lsr = 0
    for f in lsr_features:
        p = f['properties']
        if p.get('typetext') != 'TORNADO': continue
        lo, la = f['geometry']['coordinates'][:2]
        if math.hypot(*xy(la, lo)) > RADIUS: continue
        t = datetime.fromisoformat(p['valid'].replace('Z', '+00:00')).astimezone(NY)
        if t.year <= spc_last_year: continue
        if any(o.get('prelim') and o['ld'] == t.strftime('%Y-%m-%d') and pdist(*xy(la, lo), o['pts']) <= 5 for o in T): continue
        T.append(dict(t=t, ld=t.strftime('%Y-%m-%d'), lt=fmt_time(t), yr=t.year, st=p.get('state') or '', m=-1, f=0, i=0, len=0.0, w=0,
                      pts=[[la, lo]], pt=True, segs=1, prelim=True))
        n_lsr += 1
    out = []
    for o in sorted(T, key=lambda o: o['t']):
        r = dict(ld=o['ld'], lt=o['lt'], yr=o['yr'], st=o['st'], m=o['m'], f=o['f'], i=o['i'], len=round(o['len'], 1), w=o['w'],
                 a=[round(o['pts'][0][0], 4), round(o['pts'][0][1], 4)], b=[round(o['pts'][-1][0], 4), round(o['pts'][-1][1], 4)], pt=o['pt'], src='spc')
        if o.get('path'): r['path'] = o['path']; r['src'] = 'nws'
        elif len(o['pts']) > 2: r['path'] = [[round(a, 4), round(b, 4)] for a, b in o['pts']]
        if o.get('prelim'): r['src'] = 'prelim'
        out.append(r)
    print(f'tornadoes: {len(out)} (surveyed paths matched {n_match}, preliminary added {n_added + n_lsr})')
    return out

# ---------------------------------------------------------------- wind / hail
def build_points(rows, kind, lsr_features, spc_last_year):
    out = []
    for r in rows:
        try: la, lo, mag = float(r['slat']), float(r['slon']), float(r['mag'])
        except ValueError: continue
        if math.hypot(*xy(la, lo)) > RADIUS: continue
        ld = spc_local(r['date'], r['time'], r['tz']).strftime('%Y-%m-%d')
        if kind == 'wind':
            out.append([round(la, 4), round(lo, 4), int(r['yr']), int(round(mag * 1.15078)) if mag > 0 else 0, ld, (r.get('mt') or '').strip()])
        elif mag >= 1.0:
            out.append([round(la, 4), round(lo, 4), int(r['yr']), mag, ld, ''])
    pre = 0
    for f in lsr_features:
        p = f['properties']; lo, la = f['geometry']['coordinates'][:2]
        if math.hypot(*xy(la, lo)) > RADIUS: continue
        t = datetime.fromisoformat(p['valid'].replace('Z', '+00:00')).astimezone(NY)
        if t.year <= spc_last_year: continue
        try: mag = float(p.get('magnitude') or 0)
        except ValueError: mag = 0
        tt = p.get('typetext')
        if kind == 'wind' and tt in ('TSTM WND DMG', 'TSTM WND GST'):
            out.append([round(la, 4), round(lo, 4), t.year, int(round(mag)) if tt == 'TSTM WND GST' and mag else 0, t.strftime('%Y-%m-%d'), 'P']); pre += 1
        elif kind == 'hail' and tt == 'HAIL' and mag >= 1.0:
            out.append([round(la, 4), round(lo, 4), t.year, mag, t.strftime('%Y-%m-%d'), 'P']); pre += 1
    out.sort(key=lambda r: r[4])
    print(f'{kind}: {len(out)} reports ({pre} preliminary)')
    return {'reports': out, 'years': [min(r[2] for r in out), max(r[2] for r in out)], 'prelim': pre}

# ---------------------------------------------------------------- main
def main():
    now = datetime.now(NY)
    meta = read_json('meta.json', {}) or {}
    files = spc_files(); print('SPC files:', files)
    spc_last = int(re.match(r'\d{4}-(\d{4})', files['tor']).group(1))
    # preliminary reports for every year after the newest SPC year
    start = datetime(spc_last + 1, 1, 1, tzinfo=UTC)
    lsr = []
    if start < now:
        q = urllib.parse.urlencode({'sts': start.strftime('%Y%m%d%H%M'), 'ets': now.astimezone(UTC).strftime('%Y%m%d%H%M'), 'wfos': WFOS})
        lsr = json.loads(get(f'{IEM}?{q}'))['features']
    q = urllib.parse.urlencode({'where': '1=1', 'geometry': ','.join(map(str, BBOX)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
                                'spatialRel': 'esriSpatialRelIntersects', 'outFields': '*', 'outSR': 4326, 'f': 'geojson'})
    dat = json.loads(get(f'{DAT}?{q}')).get('features', [])
    print(f'DAT lines in box: {len(dat)}, preliminary storm reports: {len(lsr)}')

    old = read_json('tornadoes.json', {'tornadoes': []})
    tor = build_tornadoes(spc_rows(files['tor']), dat, lsr, spc_last)
    if len(tor) < len(old['tornadoes']) - 5:
        sys.exit(f'refusing to write tornadoes.json: {len(tor)} records vs {len(old["tornadoes"])} before')
    first = int(files['tor'][:4])
    write_json('tornadoes.json', dict(source=files['tor'], years=[first, spc_last], tornadoes=tor))
    for kind in ('wind', 'hail'):
        oldp = read_json(f'{kind}.json', {'reports': []})
        new = build_points(spc_rows(files[kind]), kind, lsr, spc_last)
        if len(new['reports']) < len(oldp['reports']) * 0.9:
            sys.exit(f'refusing to write {kind}.json: {len(new["reports"])} vs {len(oldp["reports"])} before')
        write_json(f'{kind}.json', new)
    prelim_tor = [t for t in tor if t['src'] == 'prelim']
    meta.update({
        'updated': now.strftime('%Y-%m-%d'),
        'spc': files, 'spc_last_year': spc_last,
        'prelim_from': f'{spc_last + 1}-01-01', 'prelim_tornadoes': len(prelim_tor),
        'surveyed_paths': sum(1 for t in tor if t.get('src') == 'nws' or (t.get('src') == 'prelim' and t.get('path')))
    })
    write_json('meta.json', meta)

if __name__ == '__main__':
    main()
