/* ════════════════════════════════════════════════════════════════════
   GPS HELPER — Coordinate extraction, smart-paste parsing,
   interactive Leaflet map picker, and non-technical lookup guides
   ════════════════════════════════════════════════════════════════════ */

import { escHtml, safeUrl, normaliseDir } from './utils.js';

const DECIMAL_SOURCE = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const PLAIN_PAIR_RE = new RegExp(`^(${DECIMAL_SOURCE})(?:\\s*,\\s*|\\s+)(${DECIMAL_SOURCE})$`);
const DECIMAL_TOKEN_RE = new RegExp(`^${DECIMAL_SOURCE}$`);
const GOOGLE_PIN_RE = new RegExp(`!3d(${DECIMAL_SOURCE})!4d(${DECIMAL_SOURCE})(?=[!/?#&]|$)`);
const GOOGLE_AT_RE = new RegExp(`@(${DECIMAL_SOURCE}),(${DECIMAL_SOURCE})(?=[,/?#]|$)`);
const OSM_HASH_RE = new RegExp(
  `^#map=\\d+(?:\\.\\d+)?/(${DECIMAL_SOURCE})/(${DECIMAL_SOURCE})(?:[/?#&]|$)`,
  'i'
);
const GOOGLE_HOST_RE = /(?:^|\.)(?:google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})|goo\.gl)$/i;
const OSM_HOST_RE = /(?:^|\.)(?:openstreetmap\.org|osm\.org)$/i;

const VALID_PICKER_MODES = new Set(['cafe', 'start', 'end', 'waypoint', 'idle']);
const PICKER_MODE_COLORS = {
  start: '#10b981',
  end: '#ef4444',
  cafe: '#d97706',
  waypoint: '#2cbcb3',
  idle: '#5b6778',
};

function roundCoord(n) {
  const rounded = Math.round(n * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

function cleanPlainText(val) {
  if (typeof val !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return val.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function toNumericCoord(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string' && val.trim() !== '') return Number(val);
  return NaN;
}

function toValidLatLon(pt, round = true) {
  if (!pt || typeof pt !== 'object') return null;
  const lat = toNumericCoord(pt.lat);
  const rawLon = pt.lon !== undefined ? pt.lon : pt.lng;
  const lon = toNumericCoord(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (round) {
    return { lat: roundCoord(lat), lon: roundCoord(lon) };
  }
  return { lat: lat === 0 ? 0 : lat, lon: lon === 0 ? 0 : lon };
}

function buildParsedCoord(latStr, lonStr) {
  if (!DECIMAL_TOKEN_RE.test(latStr) || !DECIMAL_TOKEN_RE.test(lonStr)) return null;
  const lat = Number(latStr);
  const lon = Number(lonStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return {
    lat: lat === 0 ? 0 : lat,
    lon: lon === 0 ? 0 : lon,
  };
}

function mapWaypointRole(type, name) {
  if (type) {
    if (/\b(FOOD|CAFE|CAFÉ|COFFEE|DRINK)\b/i.test(type)) return 'cafe';
    if (/\bWATER\b/i.test(type)) return 'water';
    if (/\b(FIRST\s*AID|AID\s*STATION|MEDICAL)\b/i.test(type)) return 'aid';
  }

  if (name) {
    if (
      /\b(?:caf[eé]?s?|coffees?|tea\s*rooms?|tearooms?|baker(?:y|ies)|refreshments?)(?![a-z0-9_])/i.test(
        name
      )
    ) {
      return 'cafe';
    }
    if (/\b(water|tap|drinking\s*water)\b/i.test(name)) return 'water';
    if (/\b(first\s*aid|aid\s*station|medical)\b/i.test(name)) return 'aid';
  }

  return 'waypoint';
}

function findFirstValidPoint(points) {
  if (!Array.isArray(points)) return null;
  for (let i = 0; i < points.length; i++) {
    const valid = toValidLatLon(points[i]);
    if (valid) return valid;
  }
  return null;
}

function findLastValidPoint(points) {
  if (!Array.isArray(points)) return null;
  for (let i = points.length - 1; i >= 0; i--) {
    const valid = toValidLatLon(points[i]);
    if (valid) return valid;
  }
  return null;
}

/**
 * Extract start, end, mapped waypoints, and compass direction from parsed GPX output.
 *
 * @param {Object|null|undefined} parsedGpx
 * @returns {{
 *   start: { lat: number, lon: number } | null,
 *   end: { lat: number, lon: number } | null,
 *   waypoints: Array<{ name: string, lat: number, lon: number, type: string, role: string }>,
 *   direction: string
 * }}
 */
export function extractGpxCoordinates(parsedGpx) {
  if (!parsedGpx || typeof parsedGpx !== 'object') {
    return { start: null, end: null, waypoints: [], direction: '' };
  }

  const start =
    parsedGpx.start !== undefined && parsedGpx.start !== null
      ? toValidLatLon(parsedGpx.start)
      : findFirstValidPoint(parsedGpx.points);

  const end =
    parsedGpx.end !== undefined && parsedGpx.end !== null
      ? toValidLatLon(parsedGpx.end)
      : findLastValidPoint(parsedGpx.points);

  const waypoints = [];
  if (Array.isArray(parsedGpx.waypoints)) {
    for (const wpt of parsedGpx.waypoints) {
      const coords = toValidLatLon(wpt);
      if (!coords) continue;
      const name = cleanPlainText(wpt.name);
      const type = cleanPlainText(wpt.type);
      waypoints.push({
        name,
        lat: coords.lat,
        lon: coords.lon,
        type,
        role: mapWaypointRole(type, name),
      });
    }
  }

  const rawDir = parsedGpx.directionFromHQ ?? parsedGpx.direction;
  const direction = normaliseDir(cleanPlainText(rawDir));

  return { start, end, waypoints, direction };
}

/**
 * Parse a coordinate string or Google Maps / OpenStreetMap URL into { lat, lon }.
 *
 * @param {string} input
 * @returns {{ lat: number, lon: number } | null}
 */
export function parseCoordinateInput(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  if (raw.length <= 128 && !/^https?:\/\//i.test(raw)) {
    const plainMatch = raw.match(PLAIN_PAIR_RE);
    if (plainMatch) {
      return buildParsedCoord(plainMatch[1], plainMatch[2]);
    }
  }

  if (!/^https?:\/\//i.test(raw)) {
    return null;
  }

  if (raw.length > 8192) {
    return null;
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();

  if (GOOGLE_HOST_RE.test(host)) {
    // 1. Exact pinned place coordinates (!3dlat!4dlon) take precedence over viewport (@lat,lon)
    const pinMatch = raw.match(GOOGLE_PIN_RE);
    if (pinMatch) {
      return buildParsedCoord(pinMatch[1], pinMatch[2]);
    }

    // 2. Query params: q, query, ll (with optional loc: prefix and trailing "(Label)")
    for (const param of ['q', 'query', 'll']) {
      const paramVal = url.searchParams.get(param);
      if (paramVal !== null) {
        let cleaned = paramVal.trim().replace(/^loc:/i, '').trim();
        if (cleaned.endsWith(')')) {
          const openIdx = cleaned.indexOf('(');
          if (openIdx > 0) {
            cleaned = cleaned.slice(0, openIdx).trim();
          }
        }
        if (cleaned.length <= 128) {
          const paramPair = cleaned.match(PLAIN_PAIR_RE);
          if (paramPair) {
            return buildParsedCoord(paramPair[1], paramPair[2]);
          }
        }
      }
    }

    // 3. Viewport coordinates (@lat,lon)
    const atMatch = url.href.match(GOOGLE_AT_RE);
    if (atMatch) {
      return buildParsedCoord(atMatch[1], atMatch[2]);
    }

    return null;
  }

  if (OSM_HOST_RE.test(host)) {
    const mlat = url.searchParams.get('mlat');
    const mlon = url.searchParams.get('mlon');
    if (mlat !== null && mlon !== null && mlat.trim() !== '' && mlon.trim() !== '') {
      return buildParsedCoord(mlat.trim(), mlon.trim());
    }

    const hashMatch = url.hash.match(OSM_HASH_RE);
    if (hashMatch) {
      return buildParsedCoord(hashMatch[1], hashMatch[2]);
    }

    return null;
  }

  return null;
}

/**
 * Attach an interactive click-to-pick and draggable marker to a Leaflet map.
 *
 * @param {Object} L - Leaflet namespace
 * @param {Object} map - Leaflet map instance
 * @param {{ onPick?: Function, initialPoint?: { lat: number, lon?: number, lng?: number } }} [opts]
 * @returns {{ setMode: Function, setMarker: Function, clearMarker: Function, destroy: Function }}
 */
export function attachMapPicker(L, map, { onPick, initialPoint } = {}) {
  if (!L || typeof L.marker !== 'function' || !map || typeof map.on !== 'function') {
    return {
      setMode() {},
      setMarker() {},
      clearMarker() {},
      destroy() {},
    };
  }

  let mode = 'cafe';
  let marker = null;
  let destroyed = false;

  function buildIcon(currentMode) {
    if (typeof L.divIcon !== 'function') return null;
    const color = PICKER_MODE_COLORS[currentMode] || PICKER_MODE_COLORS.cafe;
    return L.divIcon({
      className: `gps-picker-pin gps-picker-pin--${currentMode}`,
      html: `<span style="display:block;width:16px;height:16px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.4);"></span>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });
  }

  function handleDragEnd(e) {
    if (destroyed || mode === 'idle') return;
    const ll = e?.target?.getLatLng?.() ?? e?.latlng ?? marker?.getLatLng?.();
    const valid = toValidLatLon(ll);
    if (!valid) return;
    if (typeof onPick === 'function') {
      onPick({ lat: valid.lat, lon: valid.lon, mode });
    }
  }

  function placeOrMoveMarker(lat, lon) {
    if (marker && typeof marker.setLatLng === 'function') {
      marker.setLatLng([lat, lon]);
      return;
    }

    if (marker) {
      removeActiveMarker();
    }

    const icon = buildIcon(mode);
    const markerOpts = { draggable: true, ...(icon ? { icon } : {}) };
    marker = L.marker([lat, lon], markerOpts);
    if (marker && typeof marker.addTo === 'function') {
      marker.addTo(map);
    }
    if (marker && typeof marker.on === 'function') {
      marker.on('dragend', handleDragEnd);
    }
    if (mode === 'idle') {
      marker?.dragging?.disable?.();
    }
  }

  function removeActiveMarker() {
    if (!marker) return;
    marker.off?.('dragend', handleDragEnd);
    if (typeof map.removeLayer === 'function') {
      map.removeLayer(marker);
    } else if (typeof marker.remove === 'function') {
      marker.remove();
    }
    marker = null;
  }

  function handleMapClick(e) {
    if (destroyed || mode === 'idle') return;
    const valid = toValidLatLon(e?.latlng);
    if (!valid) return;
    placeOrMoveMarker(valid.lat, valid.lon);
    if (typeof onPick === 'function') {
      onPick({ lat: valid.lat, lon: valid.lon, mode });
    }
  }

  map.on('click', handleMapClick);

  const validInitial = toValidLatLon(initialPoint);
  if (validInitial) {
    placeOrMoveMarker(validInitial.lat, validInitial.lon);
  }

  return {
    setMode(nextMode) {
      if (destroyed || !VALID_PICKER_MODES.has(nextMode)) return;
      mode = nextMode;
      if (marker) {
        const icon = buildIcon(mode);
        if (icon && typeof marker.setIcon === 'function') {
          marker.setIcon(icon);
        }
        if (mode === 'idle') {
          marker.dragging?.disable?.();
        } else {
          marker.dragging?.enable?.();
        }
      }
    },

    setMarker(lat, lon) {
      if (destroyed) return;
      const valid = toValidLatLon({ lat, lon });
      if (!valid) return;
      placeOrMoveMarker(valid.lat, valid.lon);
    },

    clearMarker() {
      if (destroyed) return;
      removeActiveMarker();
    },

    destroy() {
      if (destroyed) return;
      removeActiveMarker();
      destroyed = true;
      map.off?.('click', handleMapClick);
    },
  };
}

/**
 * Step-by-step instructions for finding GPS coordinates across popular tools.
 */
export const COORDINATE_INSTRUCTIONS = [
  {
    id: 'google-maps-desktop',
    platform: 'Google Maps (Desktop)',
    url: 'https://maps.google.com',
    summary: 'Right-click any spot on the map to copy its exact coordinates.',
    steps: [
      'Open Google Maps in your browser and zoom in on the cafe, start point, or junction.',
      'Right-click directly on the exact location on the map.',
      'Click the numbers at the top of the pop-up menu (e.g. 52.3063, -0.0004) to copy them.',
      'Paste those numbers straight into the coordinate box here.',
    ],
    tip: 'You can also copy the full web address from your browser bar and paste it into the quick-paste box.',
  },
  {
    id: 'google-maps-mobile',
    platform: 'Google Maps (Mobile)',
    url: 'https://maps.google.com',
    summary: 'Touch and hold anywhere on the map to drop a pin and copy coordinates.',
    steps: [
      'Open the Google Maps app on your phone or tablet and zoom in on the spot.',
      'Press and hold your finger on the map until a red pin appears.',
      'Swipe up on the info card at the bottom of the screen to see the latitude and longitude numbers.',
      'Tap and hold the numbers to copy them, or tap Share and paste the link into the quick-paste box.',
    ],
    tip: 'Make sure you drop a pin on the spot rather than searching only by town name so the pin stays accurate.',
  },
  {
    id: 'garmin-connect',
    platform: 'Garmin Connect',
    url: 'https://connect.garmin.com',
    summary: 'Export the GPX file to auto-fill start, end, and course waypoints.',
    steps: [
      'Sign in to Garmin Connect and open Training & Planning > Courses.',
      'Select your route and click the gear icon (or Export) to download the GPX file.',
      'Upload that GPX file above to auto-fill start, end, distance, ascent, and any saved course points.',
      'For an extra cafe stop not in the course, click its spot on the map picker here or copy it from Google Maps.',
    ],
    tip: 'Adding Course Points marked as Food or Water in Garmin Connect lets this form pick them up automatically.',
  },
  {
    id: 'ridewithgps',
    platform: 'RideWithGPS',
    url: 'https://ridewithgps.com',
    summary: 'Use the route planner or export a GPX file with POI stops.',
    steps: [
      'Open your route in RideWithGPS on the web.',
      'In the route sidebar or planner, click Export > GPX Track (and include POI/waypoints if offered).',
      'To grab a single cafe coordinate without exporting, right-click the spot on the RideWithGPS map or view the POI details.',
      'Upload the GPX above or paste the copied latitude and longitude into the coordinate box.',
    ],
    tip: 'Marking cafe stops as Points of Interest (POI) before exporting helps keep them attached to the GPX.',
  },
  {
    id: 'komoot',
    platform: 'Komoot',
    url: 'https://www.komoot.com',
    summary: 'Download the GPX route or drop a waypoint in the planner.',
    steps: [
      'Open your planned Tour in Komoot and click More > Export to GPS Device (Download GPX).',
      'Upload the downloaded GPX file above to extract the start and finish coordinates.',
      'To find a specific cafe location, search for the cafe in Komoot or Google Maps, or click directly on the map picker here.',
      'Paste the coordinates or map link into the quick-paste box to place the pin.',
    ],
    tip: 'If Komoot shows a link or share URL, opening it in Google Maps makes copying exact decimal coordinates easy.',
  },
  {
    id: 'openstreetmap',
    platform: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org',
    summary: 'Right-click to show address/coordinates or copy the map link.',
    steps: [
      'Open OpenStreetMap and zoom in to the road, village hall, or cafe.',
      'Right-click the spot and choose Show address (or Centre map here).',
      'Copy the latitude and longitude shown in the left panel, or copy the browser URL containing #map=...',
      'Paste either the numbers or the OpenStreetMap URL into the quick-paste box.',
    ],
    tip: 'OpenStreetMap URLs with ?mlat=...&mlon=... or #map=zoom/lat/lon are supported directly by the quick-paste box.',
  },
];

/**
 * Render accessible, XSS-safe HTML accordion markup for coordinate lookup instructions.
 *
 * @param {Array<Object>} [instructions=COORDINATE_INSTRUCTIONS]
 * @returns {string}
 */
export function renderCoordinateInstructionsHtml(instructions = COORDINATE_INSTRUCTIONS) {
  const list = Array.isArray(instructions) ? instructions : [];

  const cardsHtml = list
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const id = escHtml(item.id || '');
      const platform = escHtml(item.platform || '');
      const summary = escHtml(item.summary || '');
      const tip = escHtml(item.tip || '');
      const validUrl = safeUrl(item.url);
      const steps = Array.isArray(item.steps) ? item.steps : [];

      const stepsHtml = steps.map((step) => `<li>${escHtml(step)}</li>`).join('');
      const summaryHtml = summary ? `<p class="coord-guide-card-summary">${summary}</p>` : '';
      const tipHtml = tip ? `<p class="coord-guide-tip"><strong>Tip:</strong> ${tip}</p>` : '';
      const linkHtml = validUrl
        ? `<a class="coord-guide-link" href="${escHtml(validUrl)}" target="_blank" rel="noopener noreferrer">Open ${platform || 'site'} ↗</a>`
        : '';

      return `<section class="coord-guide-card" data-platform="${id}">
  <h4>${platform}</h4>
  ${summaryHtml}
  <ol class="coord-guide-steps">${stepsHtml}</ol>
  ${tipHtml}
  ${linkHtml}
</section>`;
    })
    .join('\n');

  return `<details class="coord-guide">
  <summary class="coord-guide-summary">How to find GPS coordinates (Google Maps, Garmin Connect, RideWithGPS, Komoot, OpenStreetMap)</summary>
  <div class="coord-guide-content">
    <div class="coord-guide-grid">
      ${cardsHtml}
    </div>
  </div>
</details>`;
}
