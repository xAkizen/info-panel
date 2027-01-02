GHOST PANEL - IMPROVED BUILD

Install / deploy
1. Put server.js, db.js, package.json, .env and public/index.html in the same project layout.
2. Copy .env.example to .env and fill in your NEW OpenCelliD key and database URL. Never commit .env.
3. Run: npm install
4. Run: npm start
5. Check: GET /health

Cell lookup changes
- OpenCelliD key is read only from server-side environment; it is not embedded in the UI.
- Local DB lookup runs first and accepts padded/unpadded MNC forms.
- OpenCelliD calls have a 10-second timeout and clearer errors.
- Coordinates are checked for valid latitude/longitude; zero values are handled correctly.
- Save endpoint validates coordinates, range, bearing, sector width and signal.
- DB schema initialization is awaited before the server starts.
- Frontend lookup has a 15-second timeout, validates cell IDs and validates manual fallback coordinates.
- Existing UI, IP panel, saved-record panel, map controls, music and other sections are retained.

IMPORTANT SECURITY
The uploaded env.txt contained live database and API credentials. Revoke/rotate BOTH credentials immediately, then put the replacement values only in your deployment environment/.env. Do not upload .env or env.txt to GitHub.

Privacy note
Use data submission and network/location features only with informed authorization. A cell-tower coordinate is an approximate infrastructure location, not a person's live location.

ADDITIVE MAP ENHANCEMENTS
- Added public/map-enhancements.js and public/map-enhancements.css; original UI and application script are retained.
- Added fractional zoom, mouse-wheel zoom, double-click zoom, touch pinch zoom, keyboard navigation and pan inertia.
- Added a Leaflet base-layer selector for Satellite imagery, OpenStreetMap street tiles and CARTO dark tiles.
- Added visible tile loading/error status and a street-map fallback if satellite imagery does not load.
- Added fullscreen map control and resize/orientation invalidation.
- Replaced the active tower renderer with a custom green SVG tower marker and text-only popup rendering.
- Removed synthetic random green squares from the active renderer; only the tower coordinate and explicitly configured estimated sector/range overlays are drawn.
- Added an explicit note that latitude/longitude are optional for successful database/API lookups and used only for manual fallback.
- Added a radio consistency guard: a GSM record returned for an LTE request is not displayed as a successful LTE match; manual fallback is labelled as manual.

MAP DATA / LICENSING
- Satellite and street tiles require an internet connection and may be unavailable due to provider, network, browser or usage-policy restrictions.
- Keep required attribution visible. Review the tile provider's current terms before production or commercial deployment; do not bulk-download or redistribute tiles.
- Coverage circles and sector wedges are visual estimates, not RF propagation predictions or verified service boundaries.
