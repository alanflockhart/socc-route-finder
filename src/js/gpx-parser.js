/* ════════════════════════════════════════════════════════════════════
   GPX PARSER — Shared GPX XML parser & geodesic helpers
   ════════════════════════════════════════════════════════════════════ */

const EARTH_RADIUS_M = 6371000;
const METRES_PER_MILE = 1609.344;
const SWAVESEY_HQ = { lat: 52.3063, lon: -0.0004 };
const COMPASS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/**
 * Great-circle distance in metres between two WGS84 coordinates.
 */
export function haversineMetres(lat1, lon1, lat2, lon2) {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a = sinLat * sinLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLon * sinLon;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Forward azimuth bearing in degrees [0, 360) from point 1 to point 2.
 */
export function calcBearing(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Convert a bearing in degrees to one of 8 compass directions.
 */
export function bearingToCompass8(deg) {
  if (!Number.isFinite(deg)) return 'N';
  const idx = ((Math.round(deg / 45) % 8) + 8) % 8;
  return COMPASS_8[idx];
}

/**
 * Parse a GPX 1.0/1.1 XML string into structured track/route points, waypoints,
 * bounds, elevation metrics, and direction from Swavesey HQ.
 *
 * @param {string} xmlText
 * @returns {{
 *   name: string,
 *   points: Array<{ lat: number, lon: number, ele: number|null, time: string|null, cumDistM: number, cumDistMi: number }>,
 *   waypoints: Array<{ name: string, lat: number, lon: number, type: string, desc: string }>,
 *   start: { lat: number, lon: number },
 *   end: { lat: number, lon: number },
 *   totalDistM: number,
 *   totalDistMi: number,
 *   totalAscentM: number,
 *   totalDescentM: number,
 *   bounds: { minLat: number, maxLat: number, minLon: number, maxLon: number },
 *   directionFromHQ: string,
 *   hasElevation: boolean,
 *   maxElev: number|null,
 *   minElev: number|null
 * }}
 * @throws {Error} on invalid XML or fewer than 2 track/route points
 */
export function parseGpxText(xmlText) {
  if (typeof xmlText !== 'string' || xmlText.trim() === '') {
    throw new Error('Invalid GPX file format');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parseErr = doc.querySelector('parsererror');
  const rootName = doc.documentElement ? doc.documentElement.nodeName.toLowerCase() : '';
  if (parseErr || rootName !== 'gpx') {
    throw new Error('Invalid GPX file format');
  }

  let pointEls = doc.querySelectorAll('trk > trkseg > trkpt');
  if (pointEls.length === 0) {
    pointEls = doc.querySelectorAll('trkpt');
  }
  if (pointEls.length === 0) {
    pointEls = doc.querySelectorAll('rte > rtept');
  }
  if (pointEls.length === 0) {
    pointEls = doc.querySelectorAll('rtept');
  }
  if (pointEls.length < 2) {
    throw new Error('GPX file must contain at least 2 track or route points');
  }

  const points = [];
  let cumDistM = 0;
  let totalAscentM = 0;
  let totalDescentM = 0;
  let elevAccum = 0;
  let prevEle = null;
  let hasElevation = false;
  let maxElev = -Infinity;
  let minElev = Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let sumLat = 0;
  let sumLon = 0;

  for (const el of pointEls) {
    const lat = parseFloat(el.getAttribute('lat'));
    const lon = parseFloat(el.getAttribute('lon'));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      continue;
    }

    const eleEl = el.querySelector('ele');
    const rawEle = eleEl ? parseFloat(eleEl.textContent) : NaN;
    const ele = Number.isFinite(rawEle) ? rawEle : null;

    const timeEl = el.querySelector('time');
    const time = timeEl && timeEl.textContent ? timeEl.textContent.trim() : null;

    if (points.length > 0) {
      const prev = points[points.length - 1];
      cumDistM += haversineMetres(prev.lat, prev.lon, lat, lon);
    }

    if (ele !== null) {
      hasElevation = true;
      if (ele > maxElev) maxElev = ele;
      if (ele < minElev) minElev = ele;

      if (prevEle !== null) {
        const diff = ele - prevEle;
        if ((elevAccum >= 0 && diff >= 0) || (elevAccum <= 0 && diff <= 0)) {
          elevAccum += diff;
        } else {
          if (elevAccum > 2) totalAscentM += elevAccum;
          else if (elevAccum < -2) totalDescentM += Math.abs(elevAccum);
          elevAccum = diff;
        }
      }
      prevEle = ele;
    }

    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    sumLat += lat;
    sumLon += lon;

    points.push({
      lat,
      lon,
      ele,
      time,
      cumDistM,
      cumDistMi: cumDistM / METRES_PER_MILE,
    });
  }

  if (points.length < 2) {
    throw new Error('GPX file must contain at least 2 valid track or route points');
  }

  if (elevAccum > 2) totalAscentM += elevAccum;
  else if (elevAccum < -2) totalDescentM += Math.abs(elevAccum);

  const waypoints = [];
  for (const wpt of doc.querySelectorAll('wpt')) {
    const lat = parseFloat(wpt.getAttribute('lat'));
    const lon = parseFloat(wpt.getAttribute('lon'));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      continue;
    }
    const wName = wpt.querySelector('name')?.textContent?.trim() || '';
    const wType = wpt.querySelector('type')?.textContent?.trim() || '';
    const wDesc = wpt.querySelector('desc')?.textContent?.trim() || '';
    waypoints.push({ name: wName, lat, lon, type: wType, desc: wDesc });
  }

  const nameEl =
    doc.querySelector('trk > name') ||
    doc.querySelector('rte > name') ||
    doc.querySelector('metadata > name');
  const name = nameEl?.textContent ? nameEl.textContent.trim() : '';

  const start = { lat: points[0].lat, lon: points[0].lon };
  const end = { lat: points[points.length - 1].lat, lon: points[points.length - 1].lon };

  const centroidLat = sumLat / points.length;
  const centroidLon = sumLon / points.length;
  const useCentroid =
    haversineMetres(SWAVESEY_HQ.lat, SWAVESEY_HQ.lon, centroidLat, centroidLon) > 100;
  const targetLat = useCentroid ? centroidLat : end.lat;
  const targetLon = useCentroid ? centroidLon : end.lon;
  const directionFromHQ = bearingToCompass8(
    calcBearing(SWAVESEY_HQ.lat, SWAVESEY_HQ.lon, targetLat, targetLon)
  );

  return {
    name,
    points,
    waypoints,
    start,
    end,
    totalDistM: cumDistM,
    totalDistMi: cumDistM / METRES_PER_MILE,
    totalAscentM,
    totalDescentM,
    bounds: { minLat, maxLat, minLon, maxLon },
    directionFromHQ,
    hasElevation,
    maxElev: hasElevation ? maxElev : null,
    minElev: hasElevation ? minElev : null,
  };
}
