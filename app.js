/* Tornadoes around Cleveland, TN — map + spot checker. Plain JS, Leaflet 1.9.4. */
'use strict';

// ---------- configuration
const C = [35.1595, -84.8766];                       // downtown Cleveland
const KX = 69.1 * Math.cos(C[0] * Math.PI / 180), KY = 69.1; // miles per degree
const RADIUS = 40;                                    // miles covered by the data
const FEATURES = window.CTM_FEATURES || {};           // optional layers switched on in config.js
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const EFW = [1.6, 2.2, 3.2, 4.4, 5.8];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MLONG = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const WK = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const HOT_L = ['#cde2fb','#b7d3f6','#9ec5f4','#86b6ef','#6da7ec','#5598e7','#3987e5','#2a78d6','#256abf','#1c5cab','#184f95'];
const HOT_D = ['#0d366b','#104281','#184f95','#1c5cab','#256abf','#2a78d6','#3987e5','#5598e7','#6da7ec','#86b6ef','#9ec5f4'];
const MAJOR = new Set(['Cleveland','Chattanooga','Athens','Dalton, GA','Charleston','Benton','Ooltewah','Ringgold, GA','Etowah','Chatsworth, GA','Decatur','Georgetown','Ocoee','Apison']);

// ---------- helpers
const $ = s => document.querySelector(s);
const X = lon => (lon - C[1]) * KX;
const Y = lat => (lat - C[0]) * KY;
const toLatLng = (x, y) => [C[0] + y / KY, C[1] + x / KX];
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, w) => n === 1 ? `1 ${w}` : `${n} ${w === 'tornado' ? 'tornadoe' : w === 'injury' ? 'injurie' : w}s`;
function fmtDate(s, long) {
  const [y, m, d] = s.split('-').map(Number);
  const wd = WK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return long ? `${wd}, ${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${d}, ${y}`;
}
const scaleName = t => (t.yr >= 2007 ? 'EF' : 'F') + (t.m < 0 ? '?' : t.m);
const efVar = m => css(`--ef${Math.max(0, Math.min(4, m))}`);
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  let u = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0; u = Math.max(0, Math.min(1, u));
  return Math.hypot(px - (ax + u * dx), py - (ay + u * dy));
}
function trackDist(px, py, t) {
  const p = t.xy; if (p.length === 1) return Math.hypot(px - p[0][0], py - p[0][1]);
  let d = Infinity; for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(px, py, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
  return d;
}
const store = {
  get(k, f) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : f; } catch (e) { return f; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
};
async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }

// ---------- state
const S = { minRating: 0, era: 1950, layers: { paths: true, hot: true, wind: false, hail: false, flood: false, warn: true, shelters: true }, sel: null, pin: null, spot: null };
let TOR = [], TOWNS = [], WIND = null, HAIL = null, META = {}, UPD = {}, SHEL = null;

// ---------- boot
(async function boot() {
  const [tor, towns] = await Promise.all([getJSON('data/tornadoes.json'), getJSON('data/towns.json')]);
  META = tor; TOWNS = towns;
  TOR = tor.tornadoes.map((t, id) => {
    const pts = t.path || (t.pt ? [t.a] : [t.a, t.b]);
    const xy = pts.map(p => [X(p[1]), Y(p[0])]);
    const o = { ...t, id, pts, xy };
    o.dist = trackDist(0, 0, o);
    return o;
  });
  const opt = [];
  opt.push(getJSON('data/shelters.json').then(d => { SHEL = d; }).catch(() => {}));
  opt.push(getJSON('data/meta.json').then(d => { UPD = d || {}; }).catch(() => {}));
  if (FEATURES.wind) opt.push(getJSON('data/wind.json').then(d => { WIND = d; }).catch(() => {}));
  if (FEATURES.hail) opt.push(getJSON('data/hail.json').then(d => { HAIL = d; }).catch(() => {}));
  await Promise.all(opt);
  initMap(); initControls(); initSearch(); renderAll(); readLink();
  if (FEATURES.warn) loadAlerts(); else $('#alerts').hidden = true;
  if (FEATURES.outlook) loadOutlook();
  renderNotes();
})().catch(err => {
  $('#panel').innerHTML = `<div class="t">The map data didn’t load</div><div class="s">Reload the page. If it keeps happening, the data files may be missing from the site.</div>`;
  console.error(err);
});

const active = () => TOR.filter(t => t.yr >= S.era);
const activeMap = () => active().filter(t => t.m >= S.minRating);
const lastYear = () => Math.max(META.years[1], ...TOR.map(t => t.yr));
const yearsLabel = () => `${Math.max(S.era, META.years[0])}–${lastYear()}`;

// ---------- map
let shelterLayer, map, hotLayer, trkLayer, ptLayer, windLayer, hailLayer, floodLayer, warnLayer, townLayer, ringLayer, renderer, hotRenderer;
function initMap() {
  map = L.map('map', { zoomControl: true, preferCanvas: true, tap: true }).setView(C, 10);
  L.tileLayer(TILE_URL, { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  map.createPane('hot'); map.getPane('hot').style.zIndex = 350;
  map.createPane('flood'); map.getPane('flood').style.zIndex = 360;
  map.createPane('warn'); map.getPane('warn').style.zIndex = 370;
  renderer = L.canvas({ padding: 0.5 });
  hotRenderer = L.canvas({ padding: 0.5, pane: 'hot' });
  const warnRenderer = L.svg({ pane: 'warn' });
  hotLayer = L.layerGroup().addTo(map);
  ringLayer = L.layerGroup().addTo(map);
  trkLayer = L.layerGroup().addTo(map);
  ptLayer = L.layerGroup().addTo(map);
  windLayer = L.layerGroup(); hailLayer = L.layerGroup();
  warnLayer = L.layerGroup().addTo(map); warnLayer._r = warnRenderer;
  townLayer = L.layerGroup().addTo(map);
  shelterLayer = L.layerGroup().addTo(map);
  [10, 20, 30].forEach(r => L.circle(C, { radius: r * 1609.34, renderer, interactive: false, color: css('--muted'), weight: 1, dashArray: '2 6', fill: false }).addTo(ringLayer));
  if (FEATURES.flood) {
    const FloodTiles = L.TileLayer.extend({
      getTileUrl(c) {
        const R = 6378137, o = Math.PI * R, s = 2 * o / Math.pow(2, c.z);
        return FEATURES.flood.tileUrl([-o + c.x * s, o - (c.y + 1) * s, -o + (c.x + 1) * s, o - c.y * s].map(v => v.toFixed(2)));
      }
    });
    floodLayer = new FloodTiles('', { opacity: 0.5, pane: 'flood', minZoom: 11, maxZoom: 18, attribution: 'Flood zones: <a href="https://msc.fema.gov/portal/home">FEMA</a>' });
  }
  map.on('click', e => checkSpot(e.latlng.lat, e.latlng.lng));
  const fadeHot = () => { const z = map.getZoom(); map.getPane('hot').style.opacity = z >= 14 ? 0.35 : z >= 12 ? 0.6 : 1; };
  map.on('zoomend', () => { drawTowns(); fadeHot(); if (S.layers.flood) renderLegend(); });
  fadeHot();
  drawTowns();
  const loc = L.control({ position: 'topleft' });
  loc.onAdd = () => { const b = L.DomUtil.create('button', 'btn ghost'); b.type = 'button'; b.textContent = 'My location'; b.style.background = 'var(--surface)'; b.style.marginTop = '4px';
    L.DomEvent.disableClickPropagation(b); b.onclick = locate; return b; };
  loc.addTo(map);
}
function locate() {
  if (!navigator.geolocation) { panelMsg('Location isn’t available', 'This browser doesn’t share location. Tap the map instead.'); return; }
  panelMsg('Finding your location…', '');
  navigator.geolocation.getCurrentPosition(p => { map.setView([p.coords.latitude, p.coords.longitude], 13); checkSpot(p.coords.latitude, p.coords.longitude, 'Your location'); },
    () => panelMsg('Couldn’t get your location', 'Allow location access for this page, or tap the map instead.'), { enableHighAccuracy: true, timeout: 10000 });
}
function drawTowns() {
  townLayer.clearLayers();
  const z = map.getZoom();
  if (z > 12) return; // street labels take over
  TOWNS.forEach(t => {
    if (!MAJOR.has(t.name) && z < 11) return;
    L.circleMarker([t.lat, t.lon], { renderer, radius: t.name === 'Cleveland' ? 4 : 3, color: css('--surface'), weight: 1.5, fillColor: css('--ink'), fillOpacity: 1, interactive: false }).addTo(townLayer);
  });
}

// ---------- drawing
function drawTracks() {
  trkLayer.clearLayers(); ptLayer.clearLayers();
  if (!S.layers.paths) return;
  const surf = css('--surface');
  const list = activeMap().sort((a, b) => a.m - b.m);
  list.forEach(t => {
    const col = efVar(t.m), dim = S.sel && !S.sel.has(t.id);
    const op = dim ? 0.15 : 1;
    if (t.xy.length === 1) {
      L.circleMarker(t.pts[0], { renderer, radius: 3 + Math.max(0, t.m) * 1.2, color: surf, weight: 1.5, fillColor: col, fillOpacity: op, opacity: op, interactive: false }).addTo(ptLayer);
    } else {
      L.polyline(t.pts, { renderer, color: surf, weight: EFW[Math.max(0, t.m)] + 3, opacity: op, interactive: false, lineCap: 'round' }).addTo(trkLayer);
      L.polyline(t.pts, { renderer, color: col, weight: EFW[Math.max(0, t.m)], opacity: op, lineCap: 'round', interactive: false }).addTo(trkLayer);
    }
  });
}
let hotMax = 2;
function drawHot() {
  hotLayer.clearLayers();
  const act = activeMap(); const STEP = 1.5, cells = [];
  for (let gy = -RADIUS; gy <= RADIUS + 1e-6; gy += STEP) for (let gx = -RADIUS; gx <= RADIUS + 1e-6; gx += STEP) {
    if (Math.hypot(gx, gy) > RADIUS + 1) continue;
    let c = 0; for (const t of act) if (trackDist(gx, gy, t) <= 2) c++;
    if (c >= 2) cells.push([gx, gy, c]);
  }
  hotMax = Math.max(2, ...cells.map(c => c[2]));
  if (!S.layers.hot) return;
  const ramp = isDark() ? HOT_D : HOT_L;
  cells.forEach(([gx, gy, c]) => {
    const col = ramp[Math.min(ramp.length - 1, Math.round((c - 2) / Math.max(1, hotMax - 2) * (ramp.length - 1)))];
    L.rectangle([toLatLng(gx - STEP / 2, gy - STEP / 2), toLatLng(gx + STEP / 2, gy + STEP / 2)], { renderer: hotRenderer, stroke: false, fillColor: col, fillOpacity: 0.55, interactive: false }).addTo(hotLayer);
  });
}
function drawPoints(kind) {
  const layer = kind === 'wind' ? windLayer : hailLayer, data = kind === 'wind' ? WIND : HAIL;
  layer.clearLayers();
  if (!data || !S.layers[kind]) { map.removeLayer(layer); return; }
  const col = css(kind === 'wind' ? '--wind' : '--hail'), surf = css('--surface');
  data.reports.filter(r => r[2] >= S.era).forEach(r => {
    L.circleMarker([r[0], r[1]], { renderer, radius: 3.2, color: surf, weight: 1, fillColor: col, fillOpacity: 0.85, interactive: false }).addTo(layer);
  });
  layer.addTo(map);
}
function drawShelters() {
  shelterLayer.clearLayers();
  if (!SHEL || !S.layers.shelters) return;
  const icon = L.divIcon({ className: '', html: '<span class="shelter-ic"></span>', iconSize: [20, 20], iconAnchor: [10, 10] });
  SHEL.shelters.forEach(sh => L.marker([sh.lat, sh.lon], { icon, title: sh.name, keyboard: true }).on('click', () => showShelter(sh)).addTo(shelterLayer));
}
function showShelter(sh) {
  panelMsg(`Public storm shelter: ${esc(sh.name)}`, `${esc(sh.addr)}. Opens only when the Cleveland-Bradley County Office of Emergency Management opens its Storm Ready Rooms for severe weather. ${esc(sh.pets)}.${sh.note ? ' ' + esc(sh.note) : ''}`);
}
function drawFlood() { if (!floodLayer) return; S.layers.flood ? floodLayer.addTo(map) : map.removeLayer(floodLayer); }

// ---------- legend
function renderLegend() {
  const ramp = isDark() ? HOT_D : HOT_L;
  const sw = [0, 1, 2, 3, 4].map(m => `<span class="sw"><i style="height:${EFW[m]}px;background:var(--ef${m})"></i>${m}</span>`).join('');
  let h = `<div class="row"><span>Rating (F/EF)</span>${sw}</div>`;
  if (S.layers.hot) h += `<div class="row"><span>Paths within 2 mi</span><span>2</span><span class="ramp" style="background:linear-gradient(90deg,${ramp.join(',')})"></span><span>${hotMax}</span></div>`;
  if (S.layers.shelters && SHEL) h += `<div class="row"><span class="shkey"></span><span>Public storm shelter (opens when activated)</span></div>`;
  if (S.layers.wind && WIND) h += `<div class="row"><span class="dotkey" style="background:var(--wind)"></span><span>Damaging wind report</span></div>`;
  if (S.layers.hail && HAIL) h += `<div class="row"><span class="dotkey" style="background:var(--hail)"></span><span>Hail report (1 in or larger)</span></div>`;
  if (S.layers.flood && floodLayer) h += `<div class="row"><span>Flood zones</span><span class="sw"><i style="height:10px;background:rgb(0,230,255)"></i>High risk</span><span class="sw"><i style="height:10px;background:rgb(255,128,0)"></i>Moderate</span><span class="sw"><i style="height:10px;background:repeating-linear-gradient(135deg,rgb(255,0,0) 0 3px,transparent 3px 6px)"></i>Floodway</span>${map.getZoom() < 11 ? '<span>· zoom in to see them</span>' : ''}</div>`;
  h += `<div class="row"><span class="sw"><svg width="20" height="8" aria-hidden="true"><line x1="0" y1="4" x2="20" y2="4" stroke="currentColor" stroke-dasharray="2 4"/></svg>10, 20, 30 mi from downtown</span></div>`;
  $('#legend').innerHTML = h;
}

// ---------- panel: track, report, spot
function panelMsg(t, s) { $('#panel').innerHTML = `<div class="t">${t}</div>${s ? `<div class="s">${s}</div>` : ''}`; }
function panelDefault() {
  const n = activeMap().length;
  panelMsg(`${n} tornadoes shown, ${yearsLabel()}`, 'Tap anywhere on the map to check that spot. Its nearest tornado paths are listed there, with details.');
}
function pillFor(t) {
  const light = isDark() ? t.m <= 1 : t.m >= 2;
  return `<span class="pill" style="background:var(--ef${Math.max(0, t.m)});color:${light ? '#fff' : '#15191c'}">${scaleName(t)}</span>`;
}
function selectTrack(t) {
  S.sel = new Set([t.id]); drawTracks();
  const w = t.w ? `, up to ${t.w} yd wide` : '';
  const size = t.xy.length === 1 ? `Touchdown point only; ${t.len} mi path recorded` : `${t.len} mi path${w}`;
  const src = t.path ? 'Path traced from the National Weather Service damage survey.' : (t.xy.length > 1 ? 'Drawn as a straight line from start to end.' : '');
  const pre = t.src === 'prelim' ? ' Preliminary: details may change when NOAA publishes the official record.' : '';
  $('#panel').innerHTML = `
    <div class="t">${pillFor(t)}${fmtDate(t.ld, true)}${t.lt ? ' · ' + t.lt : ''}</div>
    <div class="s">${size}. ${plural(t.f, 'death')}, ${plural(t.i, 'injury')} along the whole path.</div>
    <div class="s">${t.dist < 0.5 ? 'Passed through downtown Cleveland' : `Came within ${t.dist.toFixed(1)} mi of downtown Cleveland`}${t.st ? ' · started in ' + t.st : ''}. ${src}${pre}</div>
    <div class="row-actions">${S.spot ? '<button class="chip" id="back">Back to this spot</button>' : ''}<button class="chip" id="clr">Clear selection</button></div>`;
  $('#clr').onclick = clearSel; if (S.spot) $('#back').onclick = () => { S.sel = null; drawTracks(); renderSpot(); };
}
function clearSel() { S.sel = null; drawTracks(); if (S.spot) renderSpot(); else panelDefault(); }

// spot check
function spotStats(lat, lon) {
  const px = X(lon), py = Y(lat);
  const tor = active().map(t => ({ t, d: trackDist(px, py, t) }));
  const within = r => tor.filter(o => o.d <= r);
  const w5 = within(5).sort((a, b) => b.t.m - a.t.m || b.t.ld.localeCompare(a.t.ld));
  const byDist = tor.slice().sort((a, b) => a.d - b.d), closest = byDist[0];
  const pts = (data, r) => data ? data.reports.filter(x => x[2] >= S.era && Math.hypot(X(x[1]) - px, Y(x[0]) - py) <= r) : null;
  const wind3 = pts(WIND, 3), hail3 = pts(HAIL, 3);
  return {
    lat, lon, down: Math.hypot(px, py), n1: within(1).length, n3: within(3).length, n5: within(5).length,
    ef2: within(3).filter(o => o.t.m >= 2).length, strongest: w5[0] ? w5[0].t : null, closest, nearest: byDist.filter(o => o.d <= 3).slice(0, 4),
    wind3: wind3 ? wind3.length : null, windMax: wind3 && wind3.length ? Math.max(...wind3.map(x => x[3] || 0)) : null,
    hail3: hail3 ? hail3.length : null, hailMax: hail3 && hail3.length ? Math.max(...hail3.map(x => x[3])) : null,
    recent: w5.slice().sort((a, b) => b.t.ld.localeCompare(a.t.ld))[0] || null, since2000: w5.filter(o => o.t.yr >= 2000).length,
    outside: Math.hypot(px, py) > RADIUS - 3
  };
}
function checkSpot(lat, lon, label) {
  S.spot = { lat, lon, label: label || '' };
  if (S.pin) S.pin.setLatLng([lat, lon]); else S.pin = L.marker([lat, lon], { keyboard: false }).addTo(map);
  S.sel = null; drawTracks();
  renderSpot();
  if (FEATURES.flood) floodAt(lat, lon).then(z => { if (S.spot && S.spot.lat === lat && S.spot.lon === lon) { S.spot.flood = z; renderSpot(); } });
}
function floodText(z) {
  if (z === undefined) return FEATURES.flood ? 'Checking FEMA…' : '—';
  if (z === null) return 'Couldn’t load';
  return z;
}
function renderSpot() {
  const s = spotStats(S.spot.lat, S.spot.lon), sp = S.spot;
  const strong = s.strongest ? `${scaleName(s.strongest)} on ${fmtDate(s.strongest.ld)}` : 'None within 5 mi';
  const close = s.closest ? `${s.closest.d.toFixed(1)} mi away (${scaleName(s.closest.t)}, ${fmtDate(s.closest.t.ld)})` : '—';
  let facts = `<li><span>Strongest (5 mi)</span><span>${strong}</span></li><li><span>Closest path</span><span>${close}</span></li>`;
  facts += `<li><span>EF2+ in 3 mi</span><span>${s.ef2}</span></li>`;
  facts += `<li><span>Most recent (5 mi)</span><span>${s.recent ? `${scaleName(s.recent.t)} on ${fmtDate(s.recent.t.ld)}, ${s.recent.d.toFixed(1)} mi away` : 'None within 5 mi'}</span></li>`;
  if (S.era < 2000 && s.n5) facts += `<li><span>Since 2000 (5 mi)</span><span>${s.since2000} of the ${s.n5}</span></li>`;
  if (s.wind3 !== null) facts += `<li><span>Wind reports</span><span>${s.wind3} within 3 mi${s.windMax ? `, strongest ${s.windMax} mph` : ''}</span></li>`;
  if (s.hail3 !== null) facts += `<li><span>Hail reports</span><span>${s.hail3} within 3 mi${s.hailMax ? `, largest ${s.hailMax} in` : ''}</span></li>`;
  if (FEATURES.flood) facts += `<li><span>Flood zone</span><span>${esc(floodText(sp.flood))}</span></li>`;
  if (SHEL) { const ns = SHEL.shelters.map(sh => ({ sh, d: Math.hypot(X(sh.lon) - X(sp.lon), Y(sh.lat) - Y(sp.lat)) })).sort((a, b) => a.d - b.d)[0]; facts += `<li><span>Nearest shelter</span><span>${esc(ns.sh.name)}, ${ns.d.toFixed(1)} mi straight-line</span></li>`; }
  facts += `<li><span>To downtown</span><span>${s.down.toFixed(1)} mi</span></li>`;
  $('#panel').innerHTML = `
    <div class="t">${sp.label ? esc(sp.label) : 'This spot'} <span class="s" style="font-family:var(--font-body);font-size:.8rem">${sp.lat.toFixed(4)}, ${sp.lon.toFixed(4)} · ${yearsLabel()}</span></div>
    ${s.outside ? '<div class="s" style="color:var(--warn)">This spot is near or past the 40-mile edge of the data, so counts here are incomplete.</div>' : ''}
    <div class="stats">
      <div class="stat"><b>${s.n1}</b><span>tornado paths within 1 mi</span></div>
      <div class="stat"><b>${s.n3}</b><span>within 3 mi</span></div>
      <div class="stat"><b>${s.n5}</b><span>within 5 mi</span></div>
    </div>
    <ul class="facts">${facts}</ul>
    ${s.nearest.length ? `<div class="row-actions"><span class="s">Nearest paths:</span>${s.nearest.map(o => `<button class="chip" data-trk="${o.t.id}">${scaleName(o.t)} · ${o.t.yr} · ${o.d.toFixed(1)} mi</button>`).join('')}</div>` : ''}
    <div class="row-actions"><input id="spotname" maxlength="40" placeholder="Name this place, e.g. 123 Oak St" value="${esc(sp.label || '')}" aria-label="Place name">${listPlaces().some(p => Math.abs(p.lat - sp.lat) < 1e-5 && Math.abs(p.lon - sp.lon) < 1e-5) ? '<button class="btn" id="savespot" disabled>Saved</button>' : '<button class="btn" id="savespot">Save to compare</button>'}<button class="chip" id="sharespot">Share link</button><button class="chip" id="reportspot">Printable report</button><button class="chip" id="clearspot">Clear</button></div><div id="sharebox"></div>`;
  document.querySelectorAll('[data-trk]').forEach(b => b.onclick = () => selectTrack(TOR[+b.dataset.trk]));
  $('#savespot').onclick = () => { savePlace($('#spotname').value.trim() || `Spot ${listPlaces().length + 1}`, sp.lat, sp.lon, sp.flood); };
  $('#sharespot').onclick = () => { const q = new URLSearchParams({ at: `${sp.lat.toFixed(5)},${sp.lon.toFixed(5)}`, z: map.getZoom() }); const nm = $('#spotname').value.trim(); if (nm) q.set('n', nm); shareLink(q, $('#sharespot'), nm || 'A spot near Cleveland, TN'); };
  $('#reportspot').onclick = () => enterReport($('#spotname').value.trim());
  $('#clearspot').onclick = () => { if (S.report) exitReport(); S.spot = null; if (S.pin) { map.removeLayer(S.pin); S.pin = null; } panelDefault(); };
}

// ---------- flood zone lookup (FEMA)
async function floodAt(lat, lon) {
  try {
    const u = FEATURES.flood.query(lat, lon);
    const r = await fetch(u); if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return FEATURES.flood.describe(j);
  } catch (e) { return null; }
}

// ---------- saved places
function listPlaces() { return store.get('ctm.places', []); }
function savePlace(name, lat, lon, flood) {
  const list = listPlaces(); list.push({ id: Date.now(), name, lat, lon, flood: flood === undefined ? undefined : flood });
  store.set('ctm.places', list); renderCompare();
  $('#savespot').textContent = 'Saved'; $('#savespot').disabled = true;
  if (FEATURES.flood && flood === undefined) floodAt(lat, lon).then(z => { const l = listPlaces(); const p = l.find(x => x.lat === lat && x.lon === lon && x.name === name); if (p) { p.flood = z; store.set('ctm.places', l); renderCompare(); } });
}
function renderCompare() {
  const list = listPlaces(), el = $('#compare');
  if (!list.length) { el.innerHTML = `<div class="empty">No saved places yet. Tap the map, name the spot and press “Save to compare.” Try a few addresses you’re considering.</div>`; return; }
  const st = list.map(p => ({ p, s: spotStats(p.lat, p.lon) }));
  const rows = [
    ['Paths within 1 mi', o => o.s.n1, true], ['Paths within 3 mi', o => o.s.n3, true], ['Paths within 5 mi', o => o.s.n5, true],
    ['EF2+ within 3 mi', o => o.s.ef2, true],
    ['Strongest within 5 mi', o => o.s.strongest ? `${scaleName(o.s.strongest)} (${o.s.strongest.yr})` : 'None', false],
    ['Closest path', o => o.s.closest ? `${o.s.closest.d.toFixed(1)} mi` : '—', false]
  ];
  if (WIND) rows.push(['Wind reports, 3 mi', o => o.s.wind3, true]);
  if (HAIL) rows.push(['Hail reports, 3 mi', o => o.s.hail3, true]);
  if (FEATURES.flood) rows.push(['FEMA flood zone', o => floodText(o.p.flood), false]);
  rows.push(['To downtown', o => `${o.s.down.toFixed(1)} mi`, false]);
  let h = `<div class="cmpwrap"><table class="cmp"><thead><tr><th></th>${st.map(o => `<th scope="col">${esc(o.p.name)}<br><button data-go="${o.p.id}">Show</button> · <button data-del="${o.p.id}">Remove</button></th>`).join('')}</tr></thead><tbody>`;
  rows.forEach(([label, f, num]) => {
    const vals = st.map(f), min = num && st.length > 1 ? Math.min(...vals) : null;
    h += `<tr><th scope="row">${label}</th>${vals.map(v => `<td class="${num && v === min ? 'best' : ''}">${esc(v)}</td>`).join('')}</tr>`;
  });
  h += `</tbody></table></div><p class="s" style="font-size:.8rem;color:var(--muted);margin-top:6px">${list.length > 1 ? 'Bold marks the lowest count in each row.' : 'Save another place to compare them side by side.'} Years: ${yearsLabel()}.</p><div class="row-actions" style="margin-top:8px"><button class="chip" id="shareplaces">Share these places</button></div><div id="sharebox2"></div>`;
  el.innerHTML = h;
  $('#shareplaces').onclick = () => { const q = new URLSearchParams({ places: list.map(p => [p.name.replace(/[~|]/g, ' '), p.lat.toFixed(5), p.lon.toFixed(5)].join('~')).join('|') }); shareLink(q, $('#shareplaces'), 'Places near Cleveland, TN', '#sharebox2'); };
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { store.set('ctm.places', listPlaces().filter(p => String(p.id) !== b.dataset.del)); renderCompare(); });
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { const p = listPlaces().find(x => String(x.id) === b.dataset.go); if (!p) return;
    map.setView([p.lat, p.lon], 13); S.spot = { lat: p.lat, lon: p.lon, label: p.name, flood: p.flood }; if (S.pin) S.pin.setLatLng([p.lat, p.lon]); else S.pin = L.marker([p.lat, p.lon]).addTo(map);
    renderSpot(); $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
}

// ---------- summary sections
function renderTiles() {
  const a = active(), n10 = a.filter(t => t.dist <= 10), ef3 = n10.filter(t => t.m >= 3).length;
  const apr = a.filter(t => +t.ld.slice(5, 7) === 4).length;
  const night = a.filter(t => { const m = /^(\d+):\d+ (AM|PM)$/.exec(t.lt || ''); if (!m) return false; let h = +m[1] % 12 + (m[2] === 'PM' ? 12 : 0); return h >= 20 || h < 6; }).length;
  const timed = a.filter(t => t.lt).length || 1;
  const pre = a.filter(t => t.src === 'prelim').length;
  $('#tiles').innerHTML = `
    <div class="tile"><b>${a.length}</b><span>tornadoes within 40 miles of downtown, ${yearsLabel()}${pre ? `, including ${pre} preliminary` : ''}</span></div>
    <div class="tile"><b>${n10.length}</b><span>came within 10 miles of downtown, and ${ef3} of those were rated F3/EF3 or stronger</span></div>
    <div class="tile"><b>${Math.round(apr / Math.max(1, a.length) * 100)}%</b><span>happened in April, and ${Math.round(night / timed * 100)}% struck at night (8 pm–6 am)</span></div>`;
  $('#yearspan').textContent = `Records ${yearsLabel()}${UPD.updated ? ' · data checked ' + fmtDate(UPD.updated) : ''}`;
}
function renderPlaces() {
  const a = active();
  const rows = TOWNS.map(t => { const px = X(t.lon), py = Y(t.lat); const near = a.filter(k => trackDist(px, py, k) <= 3);
    return { ...t, n3: near.length, ef2: near.filter(k => k.m >= 2).length, down: Math.hypot(px, py) }; })
    .filter(t => t.n3 > 0 && t.down <= 26 && !['East Cleveland', 'South Cleveland'].includes(t.name))
    .sort((p, q) => q.n3 - p.n3 || q.ef2 - p.ef2).slice(0, 14);
  const max = Math.max(1, ...rows.map(t => t.n3)), el = $('#places'); el.innerHTML = '';
  rows.forEach(t => {
    const b = document.createElement('button'); b.className = 'place'; const lo = t.n3 - t.ef2;
    b.innerHTML = `<span class="nm">${t.name}<small>${t.down < 0.5 ? 'downtown' : t.down.toFixed(1) + ' mi away'}</small></span>
      <span class="bar" style="width:${t.n3 / max * 100}%">${t.ef2 ? `<i style="flex:${t.ef2};background:var(--ef3)"></i>` : ''}${lo ? `<i style="flex:${lo};background:var(--ef0)"></i>` : ''}</span>
      <span class="v"><b>${t.n3}</b> · ${t.ef2} EF2+</span>`;
    b.setAttribute('aria-label', `${t.name}: ${t.n3} paths within 3 miles, ${t.ef2} rated 2 or stronger`);
    b.onclick = () => { map.setView([t.lat, t.lon], 12); checkSpot(t.lat, t.lon, t.name); $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    el.appendChild(b);
  });
}
function renderDays() {
  const g = new Map();
  active().forEach(t => { const d = g.get(t.ld) || { date: t.ld, cnt: 0, n10: 0, mx: -1, fat: 0, inj: 0, near: 1e9, yr: t.yr, ids: [] };
    d.cnt++; d.n10 += t.dist <= 10 ? 1 : 0; d.mx = Math.max(d.mx, t.m); d.fat += t.f; d.inj += t.i; d.near = Math.min(d.near, t.dist); d.ids.push(t.id); g.set(t.ld, d); });
  const days = [...g.values()].sort((a, b) => b.n10 - a.n10 || b.mx - a.mx || b.cnt - a.cnt).slice(0, 6);
  const named = { '2011-04-27': 'The April 2011 Super Outbreak.', '1974-04-03': 'The 1974 Super Outbreak.', '2020-04-12': 'The Easter Sunday outbreak.' };
  const el = $('#days'); el.innerHTML = '';
  days.forEach(d => {
    const div = document.createElement('div'); div.className = 'day'; div.style.borderLeftColor = `var(--ef${Math.max(0, d.mx)})`;
    div.innerHTML = `<div class="t">${fmtDate(d.date, true)}</div>
      <div class="s">${named[d.date] || ''} ${plural(d.cnt, 'tornado')} within 40 miles, ${d.n10} within 10 miles; strongest ${(d.yr >= 2007 ? 'EF' : 'F') + d.mx}. Closest came ${d.near.toFixed(1)} mi from downtown.</div>
      <div class="s">${plural(d.fat, 'death')} and ${plural(d.inj, 'injury')} across those tornadoes’ full paths.</div>
      <button class="chip">Show on map</button>`;
    div.querySelector('button').onclick = () => {
      S.minRating = 0; syncChips(); S.layers.paths = true; syncChips(); S.sel = new Set(d.ids); drawTracks(); drawHot(); renderLegend();
      panelMsg(fmtDate(d.date, true), `Highlighting ${plural(d.ids.length, 'tornado')} from this day. Tap one for details.`);
      $('#panel').insertAdjacentHTML('beforeend', '<div class="row-actions"><button class="chip" id="clr">Clear selection</button></div>'); $('#clr').onclick = clearSel;
      map.setView(C, 9); $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    el.appendChild(div);
  });
}
function barChart(svg, vals, o) {
  const W = 640, H = 220, Lp = 34, R = 8, T = 22, B = 26, n = vals.length;
  const top = Math.max(10, Math.ceil(Math.max(...vals) / 20) * 20), step = top / 4;
  const y = v => (H - B) - v / top * (H - B - T);
  const bw = (W - Lp - R) / n, w = bw * (o.gap || 0.62);
  let h = '';
  (o.shade || []).forEach(([a, b]) => { h += `<rect class="shade" x="${Lp + a * bw}" y="${T - 6}" width="${(b - a) * bw}" height="${H - B - T + 6}"/>`; });
  for (let i = 0; i <= 4; i++) { const v = step * i; h += `<line class="gridl" x1="${Lp}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${Lp - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`; }
  const hi = vals.indexOf(Math.max(...vals));
  vals.forEach((v, i) => {
    const x0 = Lp + i * bw + (bw - w) / 2, y0 = y(v), hgt = (H - B) - y0, rr = Math.min(4, hgt, w / 2);
    if (v > 0) h += `<path class="mbar${i === hi ? ' hi' : ''}" d="M${x0},${H - B} V${y0 + rr} Q${x0},${y0} ${x0 + rr},${y0} H${x0 + w - rr} Q${x0 + w},${y0} ${x0 + w},${y0 + rr} V${H - B} Z"><title>${o.title(i, v)}</title></path>`;
    const lab = o.label(i);
    if (lab) h += `<text class="axis" x="${o.tickAt === 'edge' ? Lp + i * bw : x0 + w / 2}" y="${H - 8}" text-anchor="middle">${lab}</text>`;
    if (i === hi || (o.showVal || []).includes(i)) h += `<text class="val" x="${x0 + w / 2}" y="${y0 - 6}" text-anchor="middle">${v}</text>`;
  });
  svg.innerHTML = h;
  return hi;
}
function renderMonths() {
  const a = active(), m = Array(12).fill(0); a.forEach(t => m[+t.ld.slice(5, 7) - 1]++);
  barChart($('#months'), m, { label: i => MONTHS[i], title: (i, v) => `${MLONG[i]}: ${plural(v, 'tornado')}`, showVal: [9] });
  const spring = m[2] + m[3] + m[4], fall = m[9] + m[10] + m[11], tot = a.length;
  $('#whentext').textContent = `Within 40 miles, ${spring} of ${tot} tornadoes came in March through May, and April alone had ${m[3]}. October through December added ${fall} more, often from fast-moving cold-season storms.`;
  renderHours(a);
}
function hourOf(lt) {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec((lt || '').trim());
  if (!m) return null;
  return (+m[1] % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0);
}
const hourName = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
function renderHours(a) {
  const hr = Array(24).fill(0); let known = 0;
  a.forEach(t => { const h = hourOf(t.lt); if (h !== null) { hr[h]++; known++; } });
  const hi = barChart($('#hours'), hr, { gap: 0.7, tickAt: 'edge', label: i => i % 3 ? '' : (i === 0 ? '12a' : i === 12 ? '12p' : `${i % 12}${i < 12 ? 'a' : 'p'}`), title: (i, v) => `${hourName(i)} to ${hourName((i + 1) % 24)}: ${plural(v, 'tornado')}`, shade: [[0, 6], [20, 24]] });
  const night = hr.slice(0, 6).concat(hr.slice(20)).reduce((x, y) => x + y, 0);
  $('#hourtext').textContent = known ? `${night} of ${known} tornadoes with a recorded time touched down between 8 PM and 6 AM (the shaded hours, Eastern time). The busiest hour was ${hourName(hi)} to ${hourName((hi + 1) % 24)}. Storms after dark are harder to see, so a weather radio or phone alerts that wake you up matter here.` : '';
}
function renderTable() {
  const a = active(), tb = $('#tbl tbody'); tb.innerHTML = '';
  $('#tsum').textContent = `All ${a.length} tornadoes as a table`;
  a.slice().sort((p, q) => q.ld.localeCompare(p.ld)).forEach(t => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${fmtDate(t.ld)}</td><td>${scaleName(t)}</td><td class="num">${t.dist.toFixed(1)} mi</td><td class="num">${t.len} mi</td><td class="num">${t.w ? t.w + ' yd' : '–'}</td><td class="num">${t.f}</td><td class="num">${t.i}</td><td>${t.src === 'prelim' ? 'Preliminary' : t.src === 'nws' ? 'NWS survey' : 'SPC'}</td>`;
    tb.appendChild(tr);
  });
}
function renderNotes() {
  const n = [
    `Tornadoes: NOAA Storm Prediction Center database (${esc(META.source)}), ${META.years[0]}–${META.years[1]}${META.extra ? '; ' + esc(META.extra) : ''}.`,
    'Most paths are drawn as straight lines between the recorded start and end points; real paths curve. Paths marked “NWS survey” follow the National Weather Service’s traced damage path. Tornadoes with only a touchdown point show as dots.',
    'Ratings before 2007 use the original Fujita (F) scale, shown on the same 0–5 scale as today’s Enhanced Fujita (EF) ratings. Older records were often placed at a town center and rated less consistently.',
    'Weak tornadoes were badly undercounted before Doppler radar arrived in the 1990s. Use “Since 1990” for the more complete record.',
    'Hotspots count how many paths passed within 2 miles of each point. Spot checks measure from the nearest point on each path. Neither is a forecast for any single address.'
  ];
  (FEATURES.notes || []).forEach(x => n.push(x));
  if (UPD.updated) {
    const y = (UPD.prelim_from || '').slice(0, 4);
    n.push(UPD.prelim_tornadoes ? `${plural(UPD.prelim_tornadoes, 'tornado')} since January 1, ${y} come from preliminary National Weather Service reports and may change when NOAA publishes the official record.` : `As of ${fmtDate(UPD.updated)}, preliminary National Weather Service reports show no tornadoes within 40 miles since January 1, ${y}. The official record for ${y} isn’t out yet.`);
    n.push(`The data is checked automatically every Monday; last checked ${fmtDate(UPD.updated)}.`);
  }
  n.push('Map tiles © OpenStreetMap contributors. Saved places stay in your browser only.');
  $('#notes').innerHTML = n.map(x => `<li>${x}</li>`).join('');
}

// ---------- live alerts (NWS)
async function loadAlerts() {
  const el = $('#alerts');
  try {
    const list = await FEATURES.warn.fetch();
    warnLayer.clearLayers();
    if (!list.length) { el.className = 'alerts'; el.innerHTML = `<div class="t"><span class="dot"></span>No active weather warnings or watches for the Cleveland area</div><small>From the National Weather Service · checked ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · refreshes every 2 minutes</small>`; }
    else {
      el.className = 'alerts on';
      el.innerHTML = `<div class="t"><span class="dot"></span>${plural(list.length, 'active alert')} for the Cleveland area</div><ul>${list.map(a => `<li><b>${esc(a.event)}</b> until ${esc(a.until)}${a.areas ? ` · ${esc(a.areas)}` : ''}</li>`).join('')}</ul><small>From the National Weather Service · checked ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · <a href="${FEATURES.warn.link}" target="_blank" rel="noopener">Full details at weather.gov</a></small>`;
      list.forEach(a => { if (a.geometry) L.geoJSON(a.geometry, { renderer: warnLayer._r, style: { color: css('--warn'), weight: 2, fillOpacity: 0.08 }, interactive: false }).addTo(warnLayer); });
    }
    $('[data-layer="warn"]').hidden = !list.some(a => a.geometry);
  } catch (e) {
    el.className = 'alerts'; el.innerHTML = `<div class="t"><span class="dot" style="background:var(--muted)"></span>Couldn’t check current warnings</div><small>Check <a href="${FEATURES.warn.link}" target="_blank" rel="noopener">weather.gov</a> directly. This page will try again in 2 minutes.</small>`;
  }
  setTimeout(loadAlerts, 120000);
}

// ---------- printable report for one spot
function enterReport(name) {
  if (!S.spot) return;
  if (name !== undefined) S.spot.label = name.slice(0, 40);
  const sp = S.spot, root = document.documentElement;
  if (!S.report) S.prevTheme = root.dataset.theme || '';
  S.report = true;
  root.dataset.theme = 'light';
  document.body.classList.add('report');
  const q = new URLSearchParams({ at: `${sp.lat.toFixed(5)},${sp.lon.toFixed(5)}`, z: 13 }); if (sp.label) q.set('n', sp.label);
  const link = `${location.origin}${location.pathname}?${q}`;
  q.set('report', '1'); history.replaceState(null, '', `?${q}`);
  const made = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  $('#printnote').innerHTML = `Report for ${sp.label ? esc(sp.label) + ', ' : ''}${sp.lat.toFixed(4)}, ${sp.lon.toFixed(4)}, made ${made}. Tornado counts are paths that passed within each distance, ${yearsLabel()}, from NOAA Storm Prediction Center and National Weather Service records; the most recent year is preliminary. Distances are straight-line. Live map: <span class="u">${esc(link)}</span>. Local alerts sign-up: clevelandbradleytnoem.gov/signup.html.`;
  renderAll(); map.invalidateSize(); map.setView([sp.lat, sp.lon], 13);
  window.scrollTo(0, 0);
}
function exitReport() {
  if (!S.report) return;
  S.report = false;
  const root = document.documentElement;
  if (S.prevTheme) root.dataset.theme = S.prevTheme; else delete root.dataset.theme;
  document.body.classList.remove('report');
  const q = new URLSearchParams(location.search); q.delete('report'); history.replaceState(null, '', q.toString() ? `?${q}` : location.pathname);
  renderAll(); map.invalidateSize();
  if (S.spot) setTimeout(() => $('#map').scrollIntoView({ block: 'start' }), 50);
}

// ---------- storm outlook (NOAA Storm Prediction Center)
const RISK = {
  TSTM: [1, 'Thunderstorms, not expected to be severe'],
  MRGL: [2, 'Marginal risk (level 1 of 5): isolated severe storms possible'],
  SLGT: [3, 'Slight risk (level 2 of 5): scattered severe storms possible'],
  ENH: [4, 'Enhanced risk (level 3 of 5): numerous severe storms possible'],
  MDT: [5, 'Moderate risk (level 4 of 5): widespread severe storms likely'],
  HIGH: [6, 'High risk (level 5 of 5): severe weather outbreak expected']
};
const spcTime = v => { const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v || '')); return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])) : null; };
async function loadOutlook() {
  const el = $('#outlook'), O = FEATURES.outlook;
  const get = async layer => { const r = await fetch(O.query(layer, C[0], C[1])); if (!r.ok) throw new Error(r.status); const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.features || []; };
  try {
    const res = await Promise.all(O.days.map(d => Promise.all([get(d.cat), d.tor ? get(d.tor).catch(() => null) : null])));
    const etDay = dt => dt.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const today = etDay(new Date()), tmrw = etDay(new Date(Date.now() + 864e5));
    let issued = null, top = 0, base = null;
    res.forEach(([cat], k) => { const a = cat[0] && cat[0].attributes, exp = spcTime(a && a.expire); if (exp && !base) base = exp.getTime() - (k + 1) * 864e5; if (a && !issued && k === 0) issued = spcTime(a.issue); });
    const rows = res.map(([cat, tor], k) => {
      const f = cat.map(x => x.attributes).filter(a => RISK[a.label]).sort((a, b) => RISK[b.label][0] - RISK[a.label][0])[0];
      let when = `Day ${k + 1}`;
      if (base) {
        const d = new Date(base + k * 864e5), ds = d.toISOString().slice(0, 10);
        when = (ds === today ? 'Today, ' : ds === tmrw ? 'Tomorrow, ' : '') + d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
      }
      const lvl = f ? RISK[f.label][0] : 0; top = Math.max(top, lvl);
      const fill = f && /^#[0-9a-f]{6}$/i.test(f.fill || '') ? f.fill : null;
      const pct = tor ? Math.max(0, ...tor.map(x => parseFloat(x.attributes.label)).filter(Number.isFinite)) : 0;
      const txt = f ? RISK[f.label][1] : 'No thunderstorms in the outlook';
      return `<li><span class="sw"${fill ? ` style="background:${fill}"` : ''}></span><span><b>${when}:</b> ${txt}${pct > 0 ? `. ${Math.round(pct * 100)}% chance of a tornado within 25 miles` : ''}</span></li>`;
    });
    el.className = 'outlook' + (top >= 4 ? ' on' : '');
    el.innerHTML = `<div class="t">Severe storm outlook for Cleveland</div><ul>${rows.join('')}</ul><small>NOAA Storm Prediction Center${issued ? ` · issued ${issued.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' })} Eastern` : ''} · a forecast, not a warning · <a href="${O.link}" target="_blank" rel="noopener">Full outlook</a></small>`;
    el.hidden = false;
  } catch (e) {
    el.className = 'outlook'; el.hidden = false;
    el.innerHTML = `<div class="t">Couldn’t load the severe storm outlook</div><small>See the <a href="${O.link}" target="_blank" rel="noopener">Storm Prediction Center</a> directly. This page will try again in 30 minutes.</small>`;
  }
  setTimeout(loadOutlook, 1800000);
}

// ---------- controls
function syncChips() {
  document.querySelectorAll('[data-min]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.min === S.minRating));
  document.querySelectorAll('[data-era]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.era === S.era));
  document.querySelectorAll('[data-layer]').forEach(b => b.setAttribute('aria-pressed', !!S.layers[b.dataset.layer]));
}
function initControls() {
  if (WIND) $('[data-layer="wind"]').hidden = false;
  if (HAIL) $('[data-layer="hail"]').hidden = false;
  if (floodLayer) $('[data-layer="flood"]').hidden = false;
  if (SHEL) $('[data-layer="shelters"]').hidden = false;
  document.querySelectorAll('[data-min]').forEach(b => b.onclick = () => { S.minRating = +b.dataset.min; S.sel = null; syncChips(); drawTracks(); drawHot(); renderLegend(); if (!S.spot) panelDefault(); });
  document.querySelectorAll('[data-era]').forEach(b => b.onclick = () => { S.era = +b.dataset.era; S.sel = null; syncChips(); renderAll(); });
  document.querySelectorAll('[data-layer]').forEach(b => b.onclick = () => {
    const k = b.dataset.layer; S.layers[k] = !S.layers[k]; syncChips();
    if (k === 'paths') drawTracks(); if (k === 'hot') drawHot(); if (k === 'wind' || k === 'hail') drawPoints(k); if (k === 'flood') drawFlood();
    if (k === 'shelters') drawShelters();
    if (k === 'warn') S.layers.warn ? warnLayer.addTo(map) : map.removeLayer(warnLayer);
    renderLegend();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!document.documentElement.dataset.theme) renderAll(); });
  const syncTheme = () => { const t = document.documentElement.dataset.theme || 'auto'; document.querySelectorAll('[data-theme-set]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeSet === t)); };
  document.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => {
    const t = b.dataset.themeSet;
    if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { if (t === 'auto') localStorage.removeItem('ctm.theme'); else localStorage.setItem('ctm.theme', t); } catch (e) { /* storage unavailable */ } syncTheme(); renderAll(); if (S.spot) renderSpot();
  });
  syncTheme();
  $('#printnow').onclick = () => window.print();
  $('#exitreport').onclick = exitReport;
}
function renderAll() {
  drawHot(); drawTracks(); drawPoints('wind'); drawPoints('hail'); drawFlood(); drawShelters(); renderLegend(); renderReady();
  renderTiles(); renderPlaces(); renderDays(); renderMonths(); renderTable(); renderCompare();
  if (S.spot) renderSpot(); else panelDefault();
}

// ---------- shareable links
async function shareLink(q, btn, title, boxSel) {
  const url = `${location.origin}${location.pathname}?${q.toString()}`;
  const box = $(boxSel || '#sharebox');
  try {
    if (navigator.share) { await navigator.share({ title, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); btn.textContent = 'Link copied'; setTimeout(() => { btn.textContent = btn.id === 'shareplaces' ? 'Share these places' : 'Share link'; }, 2500); }
  catch (e) { if (box) box.innerHTML = `<input readonly value="${esc(url)}" aria-label="Link to copy" style="width:100%;margin-top:6px;font:inherit;font-size:.85rem;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)">`; }
}
function readLink() {
  const q = new URLSearchParams(location.search);
  const at = (q.get('at') || '').split(',').map(Number);
  if (at.length === 2 && at.every(Number.isFinite) && Math.abs(at[0] - C[0]) < 2 && Math.abs(at[1] - C[1]) < 2) {
    const z = Math.min(18, Math.max(8, +q.get('z') || 13));
    map.setView(at, z); checkSpot(at[0], at[1], (q.get('n') || '').slice(0, 40));
    if (q.get('report') === '1') enterReport(); else setTimeout(() => $('#map').scrollIntoView({ block: 'start' }), 300);
  }
  const pl = (q.get('places') || '').split('|').map(x => x.split('~')).filter(x => x.length === 3)
    .map(([n, a, b]) => ({ name: n.slice(0, 40) || 'Shared place', lat: +a, lon: +b })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat - C[0]) < 2 && Math.abs(p.lon - C[1]) < 2).slice(0, 12);
  if (pl.length) {
    const have = listPlaces(), fresh = pl.filter(p => !have.some(h => Math.abs(h.lat - p.lat) < 1e-5 && Math.abs(h.lon - p.lon) < 1e-5));
    if (!fresh.length) return;
    const div = document.createElement('div'); div.className = 'empty'; div.style.borderStyle = 'solid';
    div.innerHTML = `<b>Someone shared ${plural(fresh.length, 'place')} with you:</b> ${fresh.map(p => esc(p.name)).join(', ')}.<div class="row-actions" style="margin-top:8px"><button class="btn" id="addshared">Add to my list</button><button class="chip" id="noshared">No thanks</button></div>`;
    $('#compare').before(div);
    $('#addshared').onclick = () => { const l = listPlaces(); fresh.forEach((p, k) => l.push({ id: Date.now() + k, ...p })); store.set('ctm.places', l); div.remove(); renderCompare();
      if (FEATURES.flood) fresh.forEach(p => floodAt(p.lat, p.lon).then(z => { const l2 = listPlaces(); const x = l2.find(h => h.lat === p.lat && h.lon === p.lon); if (x) { x.flood = z; store.set('ctm.places', l2); renderCompare(); } })); };
    $('#noshared').onclick = () => div.remove();
    setTimeout(() => div.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
  }
}

// ---------- address search (U.S. Census Bureau geocoder, JSONP because it sends no CORS headers)
let geoSeq = 0;
function censusGeocode(address) {
  return new Promise((resolve, reject) => {
    const cb = `ctmGeo${++geoSeq}`, sc = document.createElement('script');
    const done = () => { delete window[cb]; sc.remove(); clearTimeout(t); };
    const t = setTimeout(() => { done(); reject(new Error('timeout')); }, 12000);
    window[cb] = j => { done(); resolve(j); };
    sc.onerror = () => { done(); reject(new Error('network')); };
    const q = new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'jsonp', callback: cb });
    sc.src = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${q}`;
    document.head.appendChild(sc);
  });
}
const titleCase = s => s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\b(Nw|Ne|Sw|Se|Tn|Ga)\b/g, m => m.toUpperCase());
function initSearch() {
  const form = $('#search'), msg = $('#searchmsg'), input = $('#addr');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    let q = input.value.trim(); if (!q) return;
    const town = TOWNS.find(t => t.name.toLowerCase().replace(', ga', '') === q.toLowerCase().replace(/,?\s*(tn|tennessee|ga|georgia)$/, '').trim());
    if (town) { msg.textContent = ''; map.setView([town.lat, town.lon], 12); checkSpot(town.lat, town.lon, town.name); return; }
    if (!q.includes(',')) q += ', Cleveland, TN';
    msg.textContent = 'Looking up the address…';
    try {
      const j = await censusGeocode(q), m = (j.result && j.result.addressMatches) || [];
      if (!m.length) { msg.textContent = 'No match. Include the street number, city and state, like “155 Broad St NW, Cleveland, TN”.'; return; }
      const { x: lon, y: lat } = m[0].coordinates, name = titleCase(m[0].matchedAddress.split(',')[0]);
      const far = Math.hypot(X(lon), Y(lat)) > RADIUS;
      msg.textContent = `${titleCase(m[0].matchedAddress)}${m.length > 1 ? ` (best of ${m.length} matches)` : ''}${far ? ' · this is outside the 40-mile area this map covers' : ''}`;
      map.setView([lat, lon], 15); checkSpot(lat, lon, name);
      $('#map').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      msg.textContent = 'The address lookup didn’t respond. Try again, or tap the spot on the map instead.';
    }
  });
}

// ---------- readiness section
function renderReady() {
  const el = $('#ready'); if (!el) return;
  let h = `<div class="box"><h3>Watch or warning?</h3>
    <ul><li><b>Tornado watch:</b> tornadoes are possible in and near the watch area. Review your plan, check your supplies and know where you’ll shelter.</li>
    <li><b>Tornado warning:</b> a tornado has been sighted or shown on radar, and there’s imminent danger. Take shelter now.</li></ul>
    <div class="s">Definitions from the <a href="https://www.weather.gov/safety/tornado-ww" target="_blank" rel="noopener">National Weather Service</a>. For the day’s storm risk, see the <a href="https://www.spc.noaa.gov/products/outlook/" target="_blank" rel="noopener">Storm Prediction Center outlook</a>.</div></div>
    <div class="box"><h3>Where to shelter</h3>
    <ul><li><b>At home:</b> go to a basement, safe room, or an interior room on the lowest floor, away from windows.</li>
    <li><b>Mobile or manufactured home:</b> it isn’t safe in a tornado. Go to a sturdy building or a public shelter before the storm arrives.</li>
    <li><b>In a car or outdoors:</b> get to the nearest sturdy building. If you can’t, stay down in the car and cover your head, or lie in a low spot like a ditch.</li></ul>
    <div class="s">From the National Weather Service’s <a href="https://www.weather.gov/safety/tornado-during" target="_blank" rel="noopener">tornado safety page</a>.</div></div>
    <div class="box"><h3>Get local alerts</h3>
    <ul><li>Cleveland-Bradley County Emergency Management sends weather and safety alerts by text, email or voice call. <a href="https://www.clevelandbradleytnoem.gov/signup.html" target="_blank" rel="noopener">Sign up on the county’s alerts page</a>; it’s free, though your carrier may charge for texts.</li>
    <li>Tornado warnings also go out automatically to phones in the warned area as <a href="https://www.weather.gov/wrn/wea" target="_blank" rel="noopener">Wireless Emergency Alerts</a>, with a special tone and vibration. No sign-up is needed; just don’t turn emergency alerts off.</li></ul></div>
    <div class="box"><h3>Buying or building here</h3>
    <ul><li>A storm safe room can protect a household even in a strong tornado. FEMA’s <a href="https://www.fema.gov/safe-rooms" target="_blank" rel="noopener">safe room page</a> covers the design standards; check with the local building official about permits.</li>
    <li>The flood zone in a spot check is FEMA’s map only. Ask the seller about past flooding and get a flood insurance quote before you buy.</li>
    <li>Use “Since 1990” when comparing places; older records are less complete.</li></ul></div>
    <div class="box"><h3>NOAA Weather Radio</h3>
    <ul><li>Station: Chattanooga, call sign WXK-48, on <b>162.550 MHz</b>. It serves Bradley County.</li>
    <li>To get alerts only for Bradley County, program the radio with county code <b>047011</b>.</li></ul>
    <div class="s">A weather radio sounds an alarm for warnings even at night, when about a third of the tornadoes on this map touched down.</div></div>`;
  if (SHEL) {
    h += `<div class="box"><h3>Public storm shelters</h3>
      <div>The Cleveland-Bradley County Office of Emergency Management opens these four Storm Ready Rooms only when severe weather threatens. They stay open until the threat passes.</div>
      <ul>${SHEL.shelters.map((sh, i) => `<li><b>${esc(sh.name)}</b>, ${esc(sh.addr)}. ${esc(sh.pets)}. <button class="linkish" data-sh="${i}">Show on map</button></li>`).join('')}</ul>
      <div class="s">Addresses and pet rules from the county’s <a href="${esc(SHEL.link || 'https://www.clevelandbradleytnoem.gov/shelters.html')}" target="_blank" rel="noopener">Storm Ready Rooms page</a>${SHEL.checked ? ` as listed in ${esc(SHEL.checked)}` : ''}. That page shows which rooms are open during a storm; this list isn’t updated automatically.</div></div>`;
  }
  el.innerHTML = h;
  el.querySelectorAll('[data-sh]').forEach(b => b.onclick = () => { const sh = SHEL.shelters[+b.dataset.sh]; S.layers.shelters = true; syncChips(); drawShelters(); map.setView([sh.lat, sh.lon], 14); showShelter(sh); $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
}
