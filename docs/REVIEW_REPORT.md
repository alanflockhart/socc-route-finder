# SOCC Route Finder — Application Review Report & Remediation Rubric

**Branch:** `overlap-route`  
**Scope:** Milestone M1 Comprehensive Codebase, Security, Accessibility, UI/UX, and Testing Review  
**Club:** Swavesey & Over Cycling Club (SOCC)

---

## 1. Evaluation Rubric

The application is evaluated across six weighted quality dimensions (each scored `0.0–10.0`). For live club production release readiness, the weighted total must meet **>= 8.0 / 10**, every individual category must meet or exceed its pass threshold, and **zero P0 or P1 defects** may remain open.

| # | Category | Weight | Pass Threshold | Scope Evaluated |
|---|---|---|---|---|
| 1 | Functional Correctness & Reliability | 25% | >= 8.0 | CSV/GPX parsing, filtering & chronological sorting, maps, weather, TomTom road closures, route comparison, edge-case guards |
| 2 | Security & Data Hygiene | 20% | >= 9.0 | XSS prevention (`escHtml`), URL protocol allowlisting (`safeUrl`), `textContent` vs `innerHTML`, CSV type integrity |
| 3 | Accessibility (WCAG 2.1 AA) | 15% | >= 8.0 | Text/UI contrast (>=4.5:1 / >=3.0:1), touch targets (>=44x44px), dialog ARIA & focus trapping, semantic controls & labels |
| 4 | UI/UX & Visual Consistency | 15% | >= 8.0 | Responsive layout, honest estimated-chart labels, empty/error states, design token consistency |
| 5 | Coding & Web-Dev Best Practices | 15% | >= 8.0 | Shared ES modules, Chart.js/Leaflet lifecycle cleanup, ESLint/Prettier enforcement, dead code removal, Vitest test coverage |
| 6 | Performance & Resource Efficiency | 10% | >= 7.5 | LocalStorage caching TTL, GPX downsampling, Overpass distance-spaced sampling, Vite MPA chunking |
| — | **Release Gate** | **100%** | **Weighted >= 8.0** | **All category thresholds met + 0 open P0/P1 defects** |

---

## 2. Baseline vs. Post-M1 Score Summary

| Category | Weight | Baseline Score | Post-M1 Score | Status | Key Evidence |
|---|---:|---:|---:|---|---|
| 1. Functional Correctness & Reliability | 25% | 5.8 | 8.8 | PASS | Fixed stale `route-analyser.html` `SHEET_ID`/`CAFES_GID`, chord-distance elevation bug, TomTom `MultiLineString`/`Point` crashes, RFC 4180 CSV & `'1'`/`'0'` coercion, chronological `last_ridden` sort, `MTB` type badge/filter, slider cross-clamping, FMR speed/persistence, GPX-less card map overlays |
| 2. Security & Data Hygiene | 20% | 5.5 | 9.2 | PASS | Added `safeUrl()` allowlisting (`http:`/`https:`/relative only; blocks `javascript:`, `data:`, `vbscript:`, `//`) on all dynamic `href`s (`cards.js`, `map.js`, `route-analyser.html`, `normaliseGpxUrl()`); escaped `.stats-bar` and map popup fields; fixed `routeTitle` double-escape |
| 3. Accessibility (WCAG 2.1 AA) | 15% | 4.5 | 8.7 | PASS | Fixed contrast failures (`#b0bec5` 1.69:1 mobile quick buttons, white-on-teal 2.35:1, `--grey-400` 2.95:1 light muted text, white-on-green 2.54:1, dark muted opacities); enforced >=44x44px touch targets; converted `.weather-day`/`.pick-card` to `<button>`; added dialog `role="dialog"`, `aria-modal`, `Escape`, focus trap & restore |
| 4. UI/UX & Visual Consistency | 15% | 6.5 | 8.6 | PASS | Defined missing `--grey-300`/`--grey-500` tokens; replaced random sine-wave chart with deterministic dashed `"Estimated Elevation Profile (no GPX data)"`; added `Submit Route` header link with responsive wrap; fixed duplicate `Cambridge Core` dropdown option |
| 5. Coding & Web-Dev Best Practices | 15% | 5.6 | 8.9 | PASS | Extracted shared `src/js/gpx-parser.js`, `parseCsvRows()`, `computeRouteMatchScore()`, `normaliseIncidentGeometry()`; migrated `route-analyser.html` to `<script type="module">`; removed dead closure cache & `best: 'closest40'`; added ESLint + Prettier + Vitest suites importing real modules; cleaned git-tracked `dist/` & obsolete root files |
| 6. Performance & Resource Efficiency | 10% | 7.4 | 8.5 | PASS | Added `Chart.destroy()` & async request guard in `compare.js`; eliminated `Math.min(...lats)` spread stack-overflow risk in GPX bounds; preserved 500m Overpass distance sampling & Vite MPA bundle splitting |
| **Weighted Total** | **100%** | **5.78** | **8.82** | **PASS** | **Passes Release Gate (>= 8.0, all thresholds met, 0 open P0/P1 defects)** |

### Iteration 2 Remediation Addendum
- **Security hardening**: Restricted `dirBadgeClass()` to the 8-point compass allowlist (`N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`), escaped `dirBadgeClass(normDir)` in `src/js/cards.js`, and extended `safeUrl()` / `normaliseGpxUrl()` to reject `/\`, `\/`, and `\\` protocol-relative backslash variants (`/^[/\\]{2}/`).
- **Functional & layout fixes**: Added `state.closureMode === 'off'` early-return in `addClosuresToCardMap()`; added `max-height: calc(100vh - 90px); overflow-y: auto` on desktop sticky `.sidebar`; added `min-width: 0` / `overflow-wrap: anywhere` on card titles and flex/grid containers for 375px mobile viewports; required `>= 2` track/route points in `parseGpxText()`; rejected invalid calendar date rollovers (e.g. `'31 Feb'`) in `parseLastRiddenDate()`.
- **Accessibility polish**: Updated the 4 `.export-guide-content` links in `route-analyser.html` to `#0f766e`, added `aria-hidden="true"` on the `route-analyser.html` decorative header `<svg>`, and darkened `.roadwork-badge` background to `#c2410c` (`5.18:1` contrast with `#ffffff`).

---

## 3. Prioritized Defect Inventory & Remediation Status

### P0 — Critical Functional & Security Defects

| ID | File & Reference | Defect Description | M1 Status | Verification Method |
|---|---|---|---|---|
| P0-1 | `src/js/cards.js`, `src/js/map.js`, `route-analyser.html` | Dynamic `href` attributes (`cafe_maps_url`, `gpx_url`, `garmin_link`, `cafe.website`, `stop.website`) used `escHtml()` without protocol allowlisting, allowing `javascript:` / `data:` URLs. | **Fixed in M1** | `utils.test.js` (`safeUrl`), `cards.test.js`, `map.test.js` |
| P0-2 | `src/js/cards.js`, `src/js/map.js` | Unescaped HTML interpolation in `.stats-bar` (`estimated_time`, `time_with_coffee`, `direction`) and `buildRoutePopupHtml` (`timeStr`, `dir`). | **Fixed in M1** | `cards.test.js`, `map.test.js` |
| P0-3 | `route-analyser.html` | Classic inline `<script>` hardcoded stale `SHEET_ID` (`2PACX-1vQfl...`) and `CAFES_GID` (`2092417686`), failing to match live `src/js/config.js` (`2PACX-1vQeYW...`, `611949053`). | **Fixed in M1** | Vite build + `<script type="module">` import from `src/js/config.js` |
| P0-4 | `src/js/closures.js`, `route-analyser.html` | TomTom `MultiLineString` (3D array) and `Point` (1D array) geometries caused `Invalid LatLng` crashes or incomplete proximity checks. | **Fixed in M1** | `closures.test.js` (`normaliseIncidentGeometry`) |
| P0-5 | `src/js/api.js`, `route-analyser.html` | Global `'1'`/`'0'` boolean coercion turned numeric fields (`rating`, `route_number`, `ascent_metres`) into `true`/`false`; CSV line/header splitting broke quoted newlines, escaped `""`, and quoted header commas. | **Fixed in M1** | `api.test.js`, `utils.test.js` (`parseCsvRows`) |

### P1 — High-Impact Bugs, URL Alignment & Accessibility Blockers

| ID | File & Reference | Defect Description | M1 Status | Verification Method |
|---|---|---|---|---|
| P1-1 | `src/js/utils.js` | `normaliseGpxUrl()` did not handle relative `gpx/...`, `./gpx/...`, `/gpx/...`, `public/gpx/...`, legacy Netlify URLs, or GitHub `blob` URLs against Vite `BASE_URL`; Dropbox `?dl=0&rlkey=...` stripping could drop `?`. | **Fixed in M1** | `utils.test.js` |
| P1-2 | `route-analyser.html`, `src/js/gpx-parser.js` | `buildElevationProfile` accumulated straight-line chord distances between downsampled points instead of cumulative trackpoint distance (`cumDistM`); `Math.min(...lats)` risked stack overflow on large GPX tracks; `routeTitle` double-escaped `&`/`"` via `escHtml` into `textContent`. | **Fixed in M1** | `gpx-parser.test.js`, Vite build |
| P1-3 | `route-analyser.html` | Stop-window slider (`MIN_GAP = 2`) broke routes `<2 mi` and divided by `totalMiles === 0`; `navigator.clipboard.writeText` lacked optional chaining; `?gpx=` and `#gpxUrl` rejected relative/normalised club GPX paths. | **Fixed in M1** | Manual/module inspection + `utils.test.js` |
| P1-4 | `src/js/filters.js`, `index.html` | `last_ridden` sorted lexicographically (`"8 Feb"` ahead of `"22 Dec"`); type filter was case-sensitive and passed empty `r.type`; `adjustFilterRanges([])` evaluated `-Infinity`; `Cambridge Core` appeared twice in region dropdown; `distMin`/`distMax` and `ascentMin`/`ascentMax` lacked cross-clamping; `#ascentMin` `max` was `1000` instead of `4000`. | **Fixed in M1** | `filters.test.js` importing real `filters.js` exports |
| P1-5 | `src/js/cards.js`, `src/js/find-my-ride.js`, `src/js/weather.js` | `find-my-ride.js` hardcoded `15` mph instead of `route.recommended_speed_mph`; FMR scores were DOM-patched and wiped on filter change or weather-day change; `MTB` routes lacked `.badge-type-mtb` styling and `🚵` icon. | **Fixed in M1** | `find-my-ride.test.js`, `cards.test.js` |
| P1-6 | `src/js/map.js`, `src/js/closures.js` | Card maps without `gpx_url` (or on `L.GPX` error) omitted cafes and closures and rendered unlabeled `Math.random()` elevation curves. | **Fixed in M1** | `map.test.js`, `closures.test.js` |
| P1-7 | `src/js/compare.js`, `index.html` | Compare modal lacked `role="dialog"`, `aria-modal`, `aria-hidden`, `Escape` close, focus trap, and focus restoration; `Chart` instances leaked without `destroy()`; `<rtept>` GPX tracks failed; X-axis plotted point index `%` rather than linear distance (`cumDistMi`). | **Fixed in M1** | `compare.test.js` |
| P1-8 | `src/styles/style.css`, `route-analyser.html`, `index.html`, `src/js/weather.js` | Multiple WCAG 2.1 AA contrast failures (1.69:1–3.57:1), undefined `--grey-300`/`--grey-500` tokens, `<44px` touch targets (24px steppers, 30px compass points, 36x20px switch), `<div role="button">` weather/pick cards, unlabelled form inputs, and invalid `disabled` attribute on GPX `<a>`. | **Fixed in M1** | CSS token/rule audit, `cards.test.js`, Vitest/jsdom |

### P2 — Medium Code Quality, Tooling & Test Coverage Gaps

| ID | File & Reference | Defect Description | M1 Status | Verification Method |
|---|---|---|---|---|
| P2-1 | `src/js/api.js` | `estimated_time` `Math.round((dh - h) * 60)` could emit `"1 h 60 min"`; cached routes bypassed `normaliseGpxUrl`. | **Fixed in M1** | `api.test.js` |
| P2-2 | `src/js/weather.js` | `formatDateNice('not-a-date')` returned `'Invalid Date'` instead of input fallback; match-score formula duplicated across 3 modules. | **Fixed in M1** | `weather.test.js` |
| P2-3 | `src/js/closures.js`, `src/js/compare.js`, `src/js/map.js` | Dead code (`CLOSURE_CACHE_KEY`, `checkRouteClosure`, `renderClosureHtml`, `metrics[1].best`, `Math.max(radius, 10)`). | **Fixed in M1** | Static inspection + ESLint `no-unused-vars` |
| P2-4 | `src/js/utils.js` | `slugify(null)` threw `TypeError` instead of returning `''`. | **Fixed in M1** | `utils.test.js` |
| P2-5 | Repo root & test suite | Missing `.eslintrc.cjs`/`.prettierrc`; `dist/`, `netlify.toml`, `GEMINI.txt`, `files.zip` tracked in git; `filters.test.js` duplicated code instead of importing `filters.js`; `state.test.js` lacked `localStorage` stub; missing unit tests for core modules. | **Fixed in M1** | `npm run lint`, `npx prettier --check src/`, `npm test`, `git ls-files` |

### P3 — Deferred Enhancements & Operational Hardening

| ID | Area | Item Description | Status | Target Milestone |
|---|---|---|---|---|
| P3-1 | Route Overlap | Precomputed spatial index (`scripts/build-overlap-index.mjs`) + configurable UI-only route overlap detection (`ignoreMiles`, `windowMiles` presets/custom) | **Planned** | M2 |
| P3-2 | GPS Assistance | GPX start/end/`<wpt>` coordinate extractor, smart coordinate/URL paste parser, interactive map picker, external map tool instructions (`src/js/gps-helper.js`) | **Planned** | M3 |
| P3-3 | Route Upload & PR Flow | Non-technical upload wizard (`submit-route.html`), GitHub PR creation (`public/gpx/`), post-merge Google Sheet sync workflow | **Planned** | M4 |
| P3-4 | API Key Security | Restrict `TOMTOM_API_KEY` by HTTP referrer (`*.github.io/socc-route-finder/*` and `localhost`) in the TomTom Developer Portal | **Operational Recommendation** | Post-M4 / Admin |

---

## 4. Prioritized Roadmap (M2–M4 & Operational)

1. **Milestone M2 — Configurable Route-Overlap Detection (Web UI Only)**:
   - Build `scripts/build-overlap-index.mjs` wired to `prebuild` to downsample `public/gpx/*.gpx` into `public/data/gpx-tracks-index.json`.
   - Implement `src/js/overlap.js` supporting configurable initial ignore distance (default `2` miles) and configurable post-ignore overlap window(s) (default `~5 / 15 / 20` miles + custom).
   - Surface overlap controls, warnings, and badges strictly in the Route Finder web UI.
2. **Milestone M3 — GPS Coordinate Assistance & Interactive Map Picker**:
   - Implement `src/js/gps-helper.js` to extract start/end/waypoint coordinates from uploaded GPX files, parse pasted coordinates or Google Maps URLs, provide an interactive Leaflet click/drag picker for cafes/waypoints, and include step-by-step lookup instructions for Google Maps, Garmin Connect, RideWithGPS, Komoot, and OSM.
3. **Milestone M4 — Non-Technical GPX Upload & GitHub PR Approval Workflow**:
   - Build `submit-route.html` and supporting modules (`submit-main.js`, `route-submission.js`, `pr-service.js`) with local Vite dev PR preview/submission, GitHub PR creation placing GPX files in `public/gpx/`, and post-merge Google Sheet sync automation (`.github/workflows/sync-route-sheet.yml`).
4. **Operational Hardening**:
   - Apply HTTP referrer restrictions to `CONFIG.TOMTOM_API_KEY` in TomTom Developer Portal.
   - Document maintainer workflow in `ADMIN_GUIDE.md` and `docs/PR_SHEET_SETUP.md`.
