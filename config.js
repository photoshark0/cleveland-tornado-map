/* Optional layers and live sources, each checked against the live service before being switched on. */
(function () {
  const FEMA = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer';
  // County FIPS (SAME) codes for the Cleveland area: Bradley, Hamilton, Polk, McMinn, Meigs (TN); Whitfield, Murray, Catoosa (GA)
  const AREA = { '047011': 'Bradley', '047065': 'Hamilton', '047139': 'Polk', '047107': 'McMinn', '047121': 'Meigs', '013313': 'Whitfield', '013213': 'Murray', '013047': 'Catoosa' };
  const fmtUntil = iso => {
    if (!iso) return 'further notice';
    const d = new Date(iso);
    return d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  };
  function rank(f) {
    const a = f.attributes || {}, z = (a.FLD_ZONE || '').trim(), sub = (a.ZONE_SUBTY || '').toUpperCase();
    if (a.SFHA_TF === 'T') return [3 + (sub.includes('FLOODWAY') ? 1 : 0), `Zone ${z}: high risk (1% chance of flooding each year)${sub.includes('FLOODWAY') ? ', in the floodway' : ''}`];
    if (z === 'X' && (sub.includes('0.2') || sub.includes('1 PCT') || sub.includes('1 PERCENT') || sub.includes('1-PCT'))) return [2, 'Zone X (shaded): moderate risk (0.2% chance each year)'];
    if (z === 'D') return [1.5, 'Zone D: flood risk not determined'];
    if (z === 'X') return [1, 'Zone X: minimal risk'];
    return [0.5, z ? `Zone ${z}` : 'Unknown'];
  }
  window.CTM_FEATURES = {
    wind: true,
    hail: true,
    flood: {
      tileUrl(b) { // b = [xmin, ymin, xmax, ymax] in Web Mercator metres
        const dl = encodeURIComponent(JSON.stringify([{ id: 28, source: { type: 'mapLayer', mapLayerId: 28 }, drawingInfo: { showLabels: false } }]));
        return `${FEMA}/export?bbox=${b.join(',')}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&dynamicLayers=${dl}&f=image`;
      },
      query(lat, lon) {
        const p = new URLSearchParams({ geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF', returnGeometry: 'false', f: 'json' });
        return `${FEMA}/28/query?${p}`;
      },
      describe(j) {
        if (j.error) throw new Error(j.error.message);
        const f = j.features || [];
        if (!f.length) return 'Not mapped by FEMA here';
        return f.map(rank).sort((a, b) => b[0] - a[0])[0][1];
      }
    },
    warn: {
      link: 'https://forecast.weather.gov/MapClick.php?lat=35.1595&lon=-84.8766',
      async fetch() {
        const r = await fetch('https://api.weather.gov/alerts/active?area=TN,GA', { headers: { Accept: 'application/geo+json' } });
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        return (j.features || []).filter(f => (f.properties.geocode.SAME || []).some(c => AREA[c])).map(f => {
          const p = f.properties, areas = (p.geocode.SAME || []).filter(c => AREA[c]).map(c => AREA[c]);
          return { event: p.event, until: fmtUntil(p.ends || p.expires), areas: [...new Set(areas)].join(', ') + (areas.length ? (areas.length > 1 ? ' counties' : ' County') : ''), geometry: f.geometry };
        });
      }
    },
    outlook: {
      // NOAA's published copy of the Storm Prediction Center convective outlooks (ArcGIS). Layers: Day 1, 2, 3 categorical; Day 1, 2 tornado probability.
      base: 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer',
      link: 'https://www.spc.noaa.gov/products/outlook/',
      days: [{ cat: 1, tor: 3 }, { cat: 9, tor: 11 }, { cat: 17 }],
      query(layer, lat, lon) {
        const p = new URLSearchParams({ geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'dn,label,label2,valid,expire,issue,fill', returnGeometry: 'false', f: 'json' });
        return `${this.base}/${layer}/query?${p}`;
      }
    },
    notes: [
      'Wind and hail: NOAA Storm Prediction Center reports, 1955–2025, plus preliminary 2026 reports from National Weather Service offices via the Iowa Environmental Mesonet. Hail is limited to 1 inch or larger. Wind speeds are converted from knots; many are estimates. Reports depend on someone seeing and reporting damage, so towns and roads tend to have more of them than open country.',
      'Surveyed paths: National Weather Service Damage Assessment Toolkit, which covers some tornadoes since 2017 in this area. NWS calls this data preliminary.',
      'Flood zones: FEMA National Flood Hazard Layer, loaded live. Blue is high risk (1% chance of flooding each year), orange is moderate (0.2%), red stripes are the floodway. A flood zone check is a starting point; confirm with the county or a flood certification before buying.',
      'Address search uses the U.S. Census Bureau geocoder, so the addresses you type are sent to the Census Bureau. Addresses are matched to street ranges, so a pin can land a little off from the house.',
      'Storm outlook: NOAA Storm Prediction Center convective outlooks for the next three days, loaded live for downtown Cleveland. The five risk levels run from Marginal to High; tornado chances are the chance of a tornado within 25 miles of a point. An outlook is a forecast, not a warning.',
      'Time of day: touchdown times from NOAA records, shown in Eastern time. A few older records give rounded times.',
      'Warnings: National Weather Service, loaded live for Bradley, Hamilton, Polk, McMinn, Meigs, Whitfield, Murray and Catoosa counties. Don’t rely on this page for safety; use a weather radio or phone alerts.'
    ]
  };
})();
