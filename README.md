# Tornadoes around Cleveland, TN

Live site: https://photoshark0.github.io/cleveland-tornado-map/

An interactive map of tornado, damaging wind and hail history within 40 miles of downtown Cleveland, Tennessee, with FEMA flood zones and live National Weather Service warnings. Tap any spot to see what has happened near it, and save places to compare them side by side.

## Data
- Tornadoes, wind and hail: NOAA Storm Prediction Center severe weather database, 1950–2025 (wind and hail from 1955).
- Surveyed tornado paths: National Weather Service Damage Assessment Toolkit (preliminary).
- 2026 wind and hail: preliminary NWS local storm reports via the Iowa Environmental Mesonet.
- Flood zones: FEMA National Flood Hazard Layer (loaded live).
- Warnings: api.weather.gov (loaded live).
- Map tiles: © OpenStreetMap contributors.

The files in `data/` are built from those sources; `app.js` and `config.js` run the page.
