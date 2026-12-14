# Tornadoes around Cleveland, TN

Live site: https://photoshark0.github.io/cleveland-tornado-map/

An interactive map of tornado, damaging wind and hail history within 40 miles of downtown Cleveland, Tennessee, with FEMA flood zones and live National Weather Service warnings. Tap any spot to see what has happened near it, and save places to compare them side by side.

## Data
- Tornadoes, wind and hail: NOAA Storm Prediction Center severe weather database, 1950–2025 (wind and hail from 1955).
- Surveyed tornado paths: National Weather Service Damage Assessment Toolkit (preliminary).
- Tornadoes, wind and hail after 2025: preliminary NWS damage surveys and local storm reports (via the Iowa Environmental Mesonet), until NOAA publishes the official record.
- Storm shelters: Cleveland-Bradley County Office of Emergency Management (Storm Ready Rooms page, as listed October 2026).
- Flood zones: FEMA National Flood Hazard Layer (loaded live).
- Warnings: api.weather.gov (loaded live).
- Map tiles: © OpenStreetMap contributors.

A GitHub Action rebuilds the files in `data/` from those sources every Monday and republishes the site (`data/shelters.json` is edited by hand); `app.js` and `config.js` run the page.

When you change `style.css`, `config.js` or `app.js`, bump the `?v=` number on their links in `index.html` so returning visitors get the new files instead of a cached copy.
