import { parseGpxText } from './gpx-parser.js';
import { safe, slugify } from './utils.js';

const VALID_TYPES = new Set(['Road', 'MTB', 'Gravel']);
const VALID_DIRS = new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

/**
 * Extract a numeric Garmin course ID from a Garmin Connect URL or raw ID.
 */
export function extractGarminCourseId(garminUrlOrId) {
  const s = safe(garminUrlOrId);
  if (!s) return '';
  const urlMatch = s.match(/\/course\/(\d+)/i) || s.match(/COURSE_(\d+)/i);
  if (urlMatch) return urlMatch[1];
  if (/^\d{5,}$/.test(s)) return s;
  return '';
}

/**
 * Strip HTML/script tags and convert a route name into a safe PascalCase/alphanumeric stem.
 */
function sanitiseFilenameStem(routeName) {
  const withoutTags = String(routeName || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/['’]/g, '')
    .replace(/script|onerror|onload/gi, ' ');
  const words = withoutTags
    .replace(/[^A-Za-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'SOCCRoute';
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('')
    .slice(0, 48);
  return joined || 'SOCCRoute';
}

/**
 * Build canonical GPX filename matching existing public/gpx/ conventions.
 */
export function buildCanonicalGpxFilename(
  routeName,
  distMiles = 0,
  garminUrlOrId = '',
  existingFilenames = []
) {
  const stem = sanitiseFilenameStem(routeName);
  const roundedDist = Math.max(0, Math.round(Number(distMiles) || 0));
  const distTag = roundedDist > 0 ? `(${roundedDist})` : '';
  const garminId = extractGarminCourseId(garminUrlOrId);
  const baseName = garminId
    ? `COURSE_${garminId}_${stem}${distTag}`
    : `SOCC_${stem}${distTag}`;

  const existingSet = new Set(
    (existingFilenames || []).map((f) => String(f).toLowerCase())
  );
  let candidate = `${baseName}.gpx`;
  let counter = 2;
  while (existingSet.has(candidate.toLowerCase())) {
    candidate = `${baseName}-${counter}.gpx`;
    counter += 1;
  }
  return candidate;
}

/**
 * Build canonical public GPX URL compatible with normaliseGpxUrl().
 */
export function buildCanonicalGpxUrl(
  filename,
  baseOrigin = 'https://alanflockhart.github.io',
  basePath = '/socc-route-finder/'
) {
  const cleanOrigin = String(baseOrigin || '').replace(/\/+$/, '');
  const cleanBase = basePath.startsWith('/') ? basePath : `/${basePath}`;
  const normBase = cleanBase.endsWith('/') ? cleanBase : `${cleanBase}/`;
  return `${cleanOrigin}${normBase}gpx/${encodeURIComponent(filename).replace(/%28/g, '(').replace(/%29/g, ')')}`;
}

function isValidLat(val) {
  const n = Number(val);
  return val !== '' && val !== null && val !== undefined && Number.isFinite(n) && n >= -90 && n <= 90;
}

function isValidLon(val) {
  const n = Number(val);
  return val !== '' && val !== null && val !== undefined && Number.isFinite(n) && n >= -180 && n <= 180;
}

/**
 * Validate route submission form data and GPX XML text.
 */
export function validateRouteSubmission(formData = {}, gpxText = '') {
  const errors = {};
  const warnings = [];

  if (!gpxText || typeof gpxText !== 'string' || !gpxText.trim()) {
    errors.gpx = 'Please upload a valid .gpx file.';
  } else {
    try {
      const parsed = parseGpxText(gpxText);
      if (parsed.totalDistMi < 2) {
        warnings.push(
          `Short route (${parsed.totalDistMi.toFixed(1)} mi) — overlap checks ignore the first 2 miles by default.`
        );
      }
    } catch (err) {
      errors.gpx = err.message || 'Invalid GPX file.';
    }
  }

  const routeName = safe(formData.route_name);
  if (!routeName || routeName.length < 2) {
    errors.route_name = 'Route name is required (at least 2 characters).';
  }

  const type = safe(formData.type) || 'Road';
  if (!VALID_TYPES.has(type)) {
    errors.type = 'Route type must be Road, MTB, or Gravel.';
  }

  const direction = safe(formData.direction).toUpperCase();
  if (!VALID_DIRS.has(direction)) {
    errors.direction = 'Please select a compass direction (N, NE, E, SE, S, SW, W, NW).';
  }

  const dist = Number(formData.distance_miles);
  if (!Number.isFinite(dist) || dist <= 0) {
    errors.distance_miles = 'Distance must be a positive number in miles.';
  }

  const ascent = formData.ascent_metres === '' || formData.ascent_metres === undefined
    ? 0
    : Number(formData.ascent_metres);
  if (!Number.isFinite(ascent) || ascent < 0) {
    errors.ascent_metres = 'Ascent must be 0 or greater (in metres).';
  }

  if (!isValidLat(formData.start_lat) || !isValidLon(formData.start_lon)) {
    errors.start_coords = 'Valid start latitude (-90..90) and longitude (-180..180) are required.';
  }

  const garminLink = safe(formData.garmin_link);
  if (garminLink && !/^https?:\/\//i.test(garminLink)) {
    errors.garmin_link = 'Garmin Connect link must start with https:// or http://.';
  }

  if (
    (formData.end_lat !== '' && formData.end_lat !== undefined && !isValidLat(formData.end_lat)) ||
    (formData.end_lon !== '' && formData.end_lon !== undefined && !isValidLon(formData.end_lon))
  ) {
    errors.end_coords = 'End coordinates must be valid latitude/longitude values.';
  }

  const cafes = Array.isArray(formData.cafes) ? formData.cafes : [];
  cafes.forEach((cafe, i) => {
    if (!safe(cafe.name)) {
      errors[`cafe_${i}`] = `Cafe #${i + 1} needs a name.`;
    } else if (!isValidLat(cafe.lat) || !isValidLon(cafe.lon)) {
      errors[`cafe_${i}`] = `Cafe "${safe(cafe.name)}" needs valid coordinates.`;
    }
  });

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    warnings,
  };
}

function formatEstimatedTime(distMiles, speedMph) {
  const d = Number(distMiles) || 0;
  const s = Number(speedMph) || 15;
  if (d <= 0 || s <= 0) return '';
  const totalMins = Math.round((d / s) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/**
 * Build the complete PR payload, Sheet row, and file paths for submission.
 */
export function buildSubmissionPayload(formData = {}, parsedGpx = null, gpxText = '', opts = {}) {
  const routeName = safe(formData.route_name) || safe(parsedGpx?.name) || 'Untitled Route';
  const distMiles = Number(
    formData.distance_miles !== '' && formData.distance_miles !== undefined
      ? formData.distance_miles
      : parsedGpx?.totalDistMi || 0
  );
  const ascentMetres = Math.round(
    Number(
      formData.ascent_metres !== '' && formData.ascent_metres !== undefined
        ? formData.ascent_metres
        : parsedGpx?.totalAscentM || 0
    )
  );
  const speedMph = Number(formData.recommended_speed_mph) || 15;
  const filename = buildCanonicalGpxFilename(
    routeName,
    distMiles,
    formData.garmin_link,
    opts.existingFilenames || []
  );
  const slug = slugify(routeName) || `route-${Date.now()}`;
  const gpxUrl = buildCanonicalGpxUrl(filename, opts.baseOrigin, opts.basePath);
  const cafes = Array.isArray(formData.cafes)
    ? formData.cafes.map((c) => ({
        name: safe(c.name),
        lat: Number(Number(c.lat).toFixed(6)),
        lon: Number(Number(c.lon).toFixed(6)),
        notes: safe(c.notes),
      }))
    : [];

  const startLat = Number(Number(formData.start_lat ?? parsedGpx?.start?.lat ?? 0).toFixed(6));
  const startLon = Number(Number(formData.start_lon ?? parsedGpx?.start?.lon ?? 0).toFixed(6));
  const endLat = Number(Number(formData.end_lat ?? parsedGpx?.end?.lat ?? startLat).toFixed(6));
  const endLon = Number(Number(formData.end_lon ?? parsedGpx?.end?.lon ?? startLon).toFixed(6));

  const route = {
    route_name: routeName,
    region: safe(formData.region) || 'Cambridge Core',
    type: safe(formData.type) || 'Road',
    direction: safe(formData.direction).toUpperCase() || safe(parsedGpx?.directionFromHQ) || 'N',
    distance_miles: Number(distMiles.toFixed(2)),
    ascent_metres: ascentMetres,
    recommended_speed_mph: speedMph,
    estimated_time: formatEstimatedTime(distMiles, speedMph),
    garmin_link: safe(formData.garmin_link),
    gpx_url: gpxUrl,
    start_lat: startLat,
    start_lon: startLon,
    end_lat: endLat,
    end_lon: endLon,
    busway_segment: Boolean(formData.busway_segment),
    notes: safe(formData.notes),
    source: safe(formData.source) || 'Club member submission',
    rideable: true,
    cafes,
  };

  const sheetRow = {
    Region: route.region,
    Type: route.type,
    Ridable: 'TRUE',
    'Route Name': route.route_name,
    'Distance Miles': route.distance_miles,
    'Ascent (per Garmin)': route.ascent_metres,
    'Garmin Connect Link': route.garmin_link,
    'Busway Segment': route.busway_segment ? 'TRUE' : 'FALSE',
    Speed: route.recommended_speed_mph,
    Direction: route.direction,
    Notes: route.notes,
    Source: route.source,
    start_lat: route.start_lat,
    start_long: route.start_lon,
    gpx_url: route.gpx_url,
    Cafes: cafes.map((c) => `${c.name} (${c.lat}, ${c.lon})`).join('; '),
  };

  const gpxPath = `public/gpx/${filename}`;
  const submissionPath = `submissions/${slug}.json`;
  const branch = `route/${slug}`;
  const prTitle = `Add route: ${routeName} (${route.distance_miles} mi)`;
  const prBody = [
    `## New SOCC Route Submission`,
    ``,
    `- **Route:** ${routeName}`,
    `- **Type:** ${route.type} | **Region:** ${route.region} | **Direction:** ${route.direction}`,
    `- **Distance:** ${route.distance_miles} mi | **Ascent:** ${route.ascent_metres} m`,
    `- **Start:** \`${route.start_lat}, ${route.start_lon}\` | **End:** \`${route.end_lat}, ${route.end_lon}\``,
    `- **GPX File:** \`${gpxPath}\``,
    `- **Metadata File:** \`${submissionPath}\``,
    cafes.length
      ? `- **Cafes / Stops:** ${cafes.map((c) => `${c.name} (${c.lat}, ${c.lon})`).join(', ')}`
      : `- **Cafes / Stops:** None listed`,
    ``,
    `> Merging this PR automatically rebuilds the overlap index and syncs the route metadata to the Google Sheet (when configured).`,
  ].join('\n');

  return {
    slug,
    filename,
    gpxPath,
    submissionPath,
    gpxContent: gpxText,
    gpx_url: gpxUrl,
    route,
    sheetRow,
    branch,
    prTitle,
    prBody,
  };
}
