# SOCC Route Submission, PR Approval & Google Sheet Sync Setup

This guide explains how non-technical club members can submit new routes without manually pasting GPX URLs into the Google Sheet, and how admins connect optional automation.

## 1. How Route Submission Works
1. Open **Submit Route** (`submit-route.html`) from the top navigation bar.
2. Drop or select a `.gpx` file:
   - Route name, distance (miles), ascent (metres), compass direction, start/end GPS coordinates, and embedded `<wpt>` café stops are extracted automatically.
3. Add or adjust café/waypoint stops using the interactive Leaflet map picker, smart coordinate/Google Maps URL paste, or the built-in step-by-step coordinate guide.
4. Click **Preview / Dry Run** to inspect the exact `public/gpx/<filename>`, `submissions/<slug>.json`, and `gpx_url` (compatible with `normaliseGpxUrl()`).
5. Click **Submit Route PR** to open a Pull Request for club admin approval.

## 2. Automated Post-Merge Index & Sheet Sync
When a route PR is approved and merged to `master`:
- `.github/workflows/sync-route-sheet.yml` automatically rebuilds `public/data/gpx-tracks-index.json` via `npm run build:overlap-index`.
- `.github/workflows/deploy.yml` runs `npm test`, `npm run build` (which also runs `prebuild` -> `build:overlap-index`), and deploys to GitHub Pages.
- If `SOCC_SHEET_WEBHOOK_URL` is set in GitHub **Settings -> Secrets and variables -> Actions**, the workflow posts `submissions/*.json` to your Google Apps Script Web App so the Google Sheet row is appended automatically.

## 3. Optional: Public Zero-Token PR Relay (Cloudflare Worker)
For non-technical members submitting from the live GitHub Pages site without a GitHub account/PAT:
- Deploy a small Cloudflare Worker (or GitHub App endpoint) that holds a scoped fine-grained GitHub token (`Contents: write`, `Pull requests: write`) and accepts `POST` JSON payloads matching `src/js/pr-service.js`.
- Pass its URL to `submitRoutePR(payload, { mode: 'relay', relayUrl })`.

## 4. Optional: Google Apps Script Webhook for Sheet Sync
In your Google Sheet (**Extensions -> Apps Script**), deploy a Web App (`doPost(e)`) that reads `JSON.parse(e.postData.contents).sheetRow` and appends it to the `Routes` tab (deduplicating by `gpx_url`), then save the deployed `/exec` URL as the `SOCC_SHEET_WEBHOOK_URL` repository secret.
