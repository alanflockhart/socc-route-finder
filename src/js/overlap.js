/* ════════════════════════════════════════════════════════════════════
   OVERLAP ENGINE — Client-side GPX corridor overlap detection
   ════════════════════════════════════════════════════════════════════ */

import { safe, slugify, normaliseGpxUrl } from './utils.js';

export const DEFAULT_IGNORE_MILES = 2;
export const DEFAULT_WINDOW_MILES = 5;
export const DEFAULT_CELL_METRES = 120;
export const DEFAULT_GAP_TOLERANCE_MILES = 0.3;

const METRES_PER_DEG_LAT = 111320;
const DEFAULT_REF_LAT = 52.3063;

let _cachedUrl = null;
let _cachedPromise = null;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function parseNonNegNumber(val, fallback) {
  if (val === '' || val === null || val === undefined || typeof val === 'boolean') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parsePosNumber(val, fallback) {
  if (val === '' || val === null || val === undefined || typeof val === 'boolean') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Reset the in-memory memoized tracks index cache (primarily for tests/retries).
 */
export function clearTracksIndexCache() {
  _cachedUrl = null;
  _cachedPromise = null;
}

/**
 * Lazily fetch and memoize `${BASE_URL}data/gpx-tracks-index.json`.
 * Never throws and never calls console.error; returns null on failure.
 *
 * @param {string} [url]
 * @returns {Promise<object | null>}
 */
export function loadTracksIndex(url) {
  const base = (import.meta.env?.BASE_URL || '/socc-route-finder/').replace(/\/?$/, '/');
  const targetUrl = url || `${base}data/gpx-tracks-index.json`;

  if (_cachedPromise && _cachedUrl === targetUrl) {
    return _cachedPromise;
  }

  _cachedUrl = targetUrl;
  _cachedPromise = (async () => {
    try {
      const res = await fetch(targetUrl);
      if (!res || !res.ok) {
        console.warn(`[overlap] Failed to load tracks index (${res ? res.status : 'no response'})`);
        return null;
      }
      const data = await res.json();
      if (!data || typeof data !== 'object' || !data.routes || typeof data.routes !== 'object') {
        console.warn('[overlap] Invalid tracks index payload');
        return null;
      }
      return data;
    } catch (err) {
      console.warn(`[overlap] Error loading tracks index: ${err?.message || err}`);
      return null;
    }
  })();

  return _cachedPromise;
}

/**
 * Match a route row to its entry in `tracksIndex.routes` by GPX URL basename
 * (raw or URL-decoded) with fallback to Garmin Connect course ID.
 *
 * @param {object} route
 * @param {object} tracksIndex
 * @returns {object | null}
 */
export function matchRouteToTrackEntry(route, tracksIndex) {
  if (!route || !tracksIndex || typeof tracksIndex.routes !== 'object' || !tracksIndex.routes) {
    return null;
  }

  const routesMap = tracksIndex.routes;
  const rawGpx = safe(route.gpx_url);
  if (rawGpx) {
    const norm = normaliseGpxUrl(rawGpx, '/socc-route-finder/') || rawGpx;
    const noQueryHash = norm.split(/[?#]/)[0];
    const lastSeg = noQueryHash.split('/').pop() || '';
    const candidates = [lastSeg];
    try {
      const decoded = decodeURIComponent(lastSeg);
      if (decoded && decoded !== lastSeg) {
        candidates.push(decoded);
      }
    } catch {
      /* malformed percent encoding — stick with raw basename */
    }
    for (const cand of candidates) {
      if (cand && Object.prototype.hasOwnProperty.call(routesMap, cand)) {
        return routesMap[cand];
      }
    }
  }

  const garminMatch = safe(route.garmin_link).match(/course\/(\d+)/i);
  if (garminMatch) {
    const targetId = garminMatch[1];
    for (const key of Object.keys(routesMap)) {
      const entry = routesMap[key];
      if (entry && String(entry.garminId) === targetId) {
        return entry;
      }
    }
  }

  return null;
}

function buildSpatialGrid(items, totalRawSamples, ignoreMiles, dLat, dLon) {
  const nItems = items.length;
  const useInt32Hash = 90 / dLat < 0x3fffffff && 180 / dLon < 0x3fffffff;

  const rStart = new Int32Array(nItems);
  const rEnd = new Int32Array(nItems);
  const allCums = new Float64Array(totalRawSamples);
  const allCids = new Int32Array(totalRawSamples);

  const cellOwn = [];
  const cellY = [];
  const cellX = [];

  let htCap = 1024;
  while (htCap < totalRawSamples) htCap <<= 1;
  let htMask = htCap - 1;
  let htVals = useInt32Hash ? new Int32Array(htCap).fill(-1) : null;
  let htY = useInt32Hash ? new Int32Array(htCap) : null;
  let htX = useInt32Hash ? new Int32Array(htCap) : null;
  const fallbackGrid = useInt32Hash ? null : new Map();

  let out = 0;
  for (let idx = 0; idx < nItems; idx++) {
    rStart[idx] = out;
    const rawSamples = items[idx].rawSamples;
    const cap = rawSamples.length;

    for (let s = 0; s < cap; s++) {
      const pt = rawSamples[s];
      if (!Array.isArray(pt) || pt.length < 3) continue;
      const lat = Number(pt[0]);
      const lon = Number(pt[1]);
      const cumMiles = Number(pt[2]);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        !Number.isFinite(cumMiles) ||
        cumMiles < ignoreMiles - 1e-9
      ) {
        continue;
      }

      const iy = Math.floor(lat / dLat);
      const ix = Math.floor(lon / dLon);
      let cid;

      if (useInt32Hash) {
        let h = (Math.imul(iy, 73856093) ^ Math.imul(ix, 19349663)) & htMask;
        cid = -1;
        while (htVals[h] !== -1) {
          if (htY[h] === iy && htX[h] === ix) {
            cid = htVals[h];
            const own = cellOwn[cid];
            if (own[own.length - 1] !== idx) {
              own.push(idx);
            }
            break;
          }
          h = (h + 1) & htMask;
        }
        if (cid === -1) {
          if (cellOwn.length * 10 >= htCap * 6) {
            const newCap = htCap << 1;
            const newMask = newCap - 1;
            const newVals = new Int32Array(newCap).fill(-1);
            const newY = new Int32Array(newCap);
            const newX = new Int32Array(newCap);
            for (let slot = 0; slot < htCap; slot++) {
              const existingCid = htVals[slot];
              if (existingCid === -1) continue;
              const ey = htY[slot];
              const ex = htX[slot];
              let nh = (Math.imul(ey, 73856093) ^ Math.imul(ex, 19349663)) & newMask;
              while (newVals[nh] !== -1) nh = (nh + 1) & newMask;
              newVals[nh] = existingCid;
              newY[nh] = ey;
              newX[nh] = ex;
            }
            htCap = newCap;
            htMask = newMask;
            htVals = newVals;
            htY = newY;
            htX = newX;
            h = (Math.imul(iy, 73856093) ^ Math.imul(ix, 19349663)) & htMask;
            while (htVals[h] !== -1) h = (h + 1) & htMask;
          }
          cid = cellOwn.length;
          htVals[h] = cid;
          htY[h] = iy;
          htX[h] = ix;
          cellY.push(iy);
          cellX.push(ix);
          cellOwn.push([idx]);
        }
      } else {
        const key = `${iy}:${ix}`;
        cid = fallbackGrid.get(key);
        if (cid === undefined) {
          cid = cellOwn.length;
          fallbackGrid.set(key, cid);
          cellY.push(iy);
          cellX.push(ix);
          cellOwn.push([idx]);
        } else {
          const own = cellOwn[cid];
          if (own[own.length - 1] !== idx) {
            own.push(idx);
          }
        }
      }

      allCids[out] = cid;
      allCums[out] = cumMiles;
      out++;
    }
    rEnd[idx] = out;
  }

  return {
    rStart,
    rEnd,
    allCids,
    allCums,
    cellOwn,
    cellY,
    cellX,
    cellNb: new Array(cellOwn.length),
    useInt32Hash,
    htVals,
    htY,
    htX,
    htMask,
    fallbackGrid,
  };
}

function resolveCellNeighbors(cid, grid, neighborScratch) {
  const { cellNb, cellY, cellX, cellOwn, useInt32Hash, htVals, htY, htX, htMask, fallbackGrid } =
    grid;
  const collected = [];
  const cy = cellY[cid];
  const cx = cellX[cid];

  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      let adjId = -1;
      if (useInt32Hash) {
        let h = (Math.imul(ny, 73856093) ^ Math.imul(nx, 19349663)) & htMask;
        while (htVals[h] !== -1) {
          if (htY[h] === ny && htX[h] === nx) {
            adjId = htVals[h];
            break;
          }
          h = (h + 1) & htMask;
        }
      } else {
        const found = fallbackGrid.get(`${ny}:${nx}`);
        if (found !== undefined) adjId = found;
      }
      if (adjId < 0) continue;

      const own = cellOwn[adjId];
      for (let k = 0; k < own.length; k++) {
        const j = own[k];
        if (neighborScratch[j] === 0) {
          neighborScratch[j] = 1;
          collected.push(j);
        }
      }
    }
  }

  for (let k = 0; k < collected.length; k++) {
    neighborScratch[collected[k]] = 0;
  }
  cellNb[cid] = collected;
  return collected;
}

function scanRouteRuns(i, grid, neighborScratch, runStart, runEnd, gapLimit) {
  const nItems = runStart.length;
  runStart.fill(-1);
  runEnd.fill(-1);
  const closedRuns = new Array(nItems);
  const { rStart, rEnd, allCids, allCums, cellNb } = grid;
  const start = rStart[i];
  const end = rEnd[i];
  let prevCid = -1;
  let neighbors = null;

  for (let s = start; s < end; s++) {
    const cumMiles = allCums[s];
    const cid = allCids[s];
    if (cid !== prevCid) {
      prevCid = cid;
      neighbors = cellNb[cid];
      if (neighbors === undefined) {
        neighbors = resolveCellNeighbors(cid, grid, neighborScratch);
      }
    }

    for (let k = 0; k < neighbors.length; k++) {
      const j = neighbors[k];
      if (j === i) continue;

      const prevEnd = runEnd[j];
      if (prevEnd >= 0) {
        if (cumMiles - prevEnd <= gapLimit) {
          runEnd[j] = cumMiles;
        } else {
          const startM = runStart[j];
          const miles = round2(prevEnd - startM);
          if (miles > 0) {
            let list = closedRuns[j];
            if (!list) {
              list = [];
              closedRuns[j] = list;
            }
            list.push({ startMiles: round2(startM), endMiles: round2(prevEnd), miles });
          }
          runStart[j] = cumMiles;
          runEnd[j] = cumMiles;
        }
      } else {
        runStart[j] = cumMiles;
        runEnd[j] = cumMiles;
      }
    }
  }

  for (let j = 0; j < nItems; j++) {
    const endM = runEnd[j];
    if (endM >= 0) {
      const startM = runStart[j];
      const miles = round2(endM - startM);
      if (miles > 0) {
        let list = closedRuns[j];
        if (!list) {
          list = [];
          closedRuns[j] = list;
        }
        list.push({ startMiles: round2(startM), endMiles: round2(endM), miles });
      }
    }
  }

  return closedRuns;
}

/**
 * Compute pairwise route overlaps across the provided route catalog using a
 * spatial hash grid with 3x3 cell neighborhood lookup and contiguous run spans.
 *
 * @param {Array<object>} routes
 * @param {object} tracksIndex
 * @param {{
 *   ignoreMiles?: number,
 *   windowMiles?: number,
 *   mode?: 'contiguous' | 'cumulative',
 *   cellMetres?: number,
 *   toleranceMetres?: number,
 *   gapToleranceMiles?: number
 * }} [opts]
 * @returns {Map<string, Array<{
 *   partnerSlug: string,
 *   partnerName: string,
 *   sharedMiles: number,
 *   maxContiguousMiles: number,
 *   matchedWindows: Array<{ startMiles: number, endMiles: number, miles: number }>
 * }>>}
 */
export function computeRouteOverlaps(routes, tracksIndex, opts = {}) {
  const result = new Map();
  if (
    !Array.isArray(routes) ||
    routes.length === 0 ||
    !tracksIndex ||
    typeof tracksIndex.routes !== 'object' ||
    !tracksIndex.routes
  ) {
    return result;
  }

  const ignoreMiles = parseNonNegNumber(opts.ignoreMiles, DEFAULT_IGNORE_MILES);
  const windowMiles = parsePosNumber(opts.windowMiles, DEFAULT_WINDOW_MILES);
  const cellMetres = parsePosNumber(opts.cellMetres ?? opts.toleranceMetres, DEFAULT_CELL_METRES);
  const gapToleranceMiles = parseNonNegNumber(opts.gapToleranceMiles, DEFAULT_GAP_TOLERANCE_MILES);
  const mode = opts.mode === 'cumulative' ? 'cumulative' : 'contiguous';

  const items = [];
  const seenSlugs = new Set();
  let latSum = 0;
  let totalRawSamples = 0;

  for (const route of routes) {
    if (!route) continue;
    const slug = safe(route.slug) || slugify(route.route_name);
    if (!slug || seenSlugs.has(slug)) continue;

    const entry = matchRouteToTrackEntry(route, tracksIndex);
    if (!entry || !Array.isArray(entry.samples) || entry.samples.length < 2) continue;

    const rawSamples = entry.samples;
    let firstValidLat = NaN;
    for (let sIdx = 0; sIdx < rawSamples.length; sIdx++) {
      const s = rawSamples[sIdx];
      if (!Array.isArray(s) || s.length < 3) continue;
      const lat = Number(s[0]);
      const lon = Number(s[1]);
      const cumMiles = Number(s[2]);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Number.isFinite(cumMiles) &&
        cumMiles >= ignoreMiles - 1e-9
      ) {
        if (Number.isNaN(firstValidLat)) {
          firstValidLat = lat;
        } else {
          seenSlugs.add(slug);
          latSum += firstValidLat;
          totalRawSamples += rawSamples.length;
          items.push({
            slug,
            name: safe(route.route_name) || slug,
            rawSamples,
          });
          break;
        }
      }
    }
  }

  if (items.length < 2) {
    return result;
  }

  const refLat = latSum / items.length || DEFAULT_REF_LAT;
  const cosLat = Math.max(0.1, Math.cos((refLat * Math.PI) / 180));
  const dLat = cellMetres / METRES_PER_DEG_LAT;
  const dLon = cellMetres / (METRES_PER_DEG_LAT * cosLat);

  const nItems = items.length;
  const grid = buildSpatialGrid(items, totalRawSamples, ignoreMiles, dLat, dLon);
  const neighborScratch = new Int32Array(nItems);
  const runStart = new Float64Array(nItems);
  const runEnd = new Float64Array(nItems);
  const gapLimit = gapToleranceMiles + 1e-6;

  for (let i = 0; i < nItems; i++) {
    const closedRuns = scanRouteRuns(i, grid, neighborScratch, runStart, runEnd, gapLimit);
    const overlapsForRoute = [];

    for (let j = 0; j < nItems; j++) {
      const matchedWindows = closedRuns[j];
      if (!matchedWindows) continue;
      let totalShared = 0;
      let maxRun = 0;

      for (let r = 0; r < matchedWindows.length; r++) {
        const miles = matchedWindows[r].miles;
        totalShared += miles;
        if (miles > maxRun) maxRun = miles;
      }

      const sharedMiles = round2(totalShared);
      const maxContiguousMiles = round2(maxRun);
      const metric = mode === 'cumulative' ? sharedMiles : maxContiguousMiles;

      if (metric >= windowMiles) {
        overlapsForRoute.push({
          partnerSlug: items[j].slug,
          partnerName: items[j].name,
          sharedMiles,
          maxContiguousMiles,
          matchedWindows,
        });
      }
    }

    if (overlapsForRoute.length > 0) {
      overlapsForRoute.sort((a, b) => {
        if (mode === 'cumulative') {
          if (b.sharedMiles !== a.sharedMiles) return b.sharedMiles - a.sharedMiles;
          if (b.maxContiguousMiles !== a.maxContiguousMiles) {
            return b.maxContiguousMiles - a.maxContiguousMiles;
          }
        } else {
          if (b.maxContiguousMiles !== a.maxContiguousMiles) {
            return b.maxContiguousMiles - a.maxContiguousMiles;
          }
          if (b.sharedMiles !== a.sharedMiles) return b.sharedMiles - a.sharedMiles;
        }
        return a.partnerName.localeCompare(b.partnerName);
      });
      result.set(items[i].slug, overlapsForRoute);
    }
  }

  return result;
}

/**
 * Extract partner route polyline and overlapping corridor segments for map display.
 *
 * @param {object} mainRoute
 * @param {object} partnerRoute
 * @param {object} tracksIndex
 * @param {{ ignoreMiles?: number, cellMetres?: number }} [opts]
 * @returns {{ partnerLatLngs: Array<[number, number]>, sharedSegments: Array<Array<[number, number]>> }}
 */
export function getOverlapOverlaySegments(mainRoute, partnerRoute, tracksIndex, opts = {}) {
  const mainEntry = matchRouteToTrackEntry(mainRoute, tracksIndex);
  const partnerEntry = matchRouteToTrackEntry(partnerRoute, tracksIndex);
  if (!mainEntry || !partnerEntry) {
    return { partnerLatLngs: [], sharedSegments: [] };
  }

  const ignoreMiles = parseNonNegNumber(opts.ignoreMiles, DEFAULT_IGNORE_MILES);
  const cellMetres = parsePosNumber(opts.cellMetres, DEFAULT_CELL_METRES);

  const refLat = Number.isFinite(Number(mainEntry.start?.[0]))
    ? Number(mainEntry.start[0])
    : DEFAULT_REF_LAT;
  const cosLat = Math.max(0.15, Math.abs(Math.cos((refLat * Math.PI) / 180)));
  const dLat = cellMetres / METRES_PER_DEG_LAT;
  const dLon = cellMetres / (METRES_PER_DEG_LAT * cosLat);

  const mainCells = new Set();
  for (const pt of mainEntry.samples || []) {
    if (!Array.isArray(pt) || pt.length < 3) continue;
    const lat = Number(pt[0]);
    const lon = Number(pt[1]);
    const cum = Number(pt[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || cum < ignoreMiles - 1e-9) continue;
    const iy = Math.floor(lat / dLat);
    const ix = Math.floor(lon / dLon);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        mainCells.add(`${iy + dy}:${ix + dx}`);
      }
    }
  }

  const partnerLatLngs = [];
  const sharedSegments = [];
  let currentSeg = [];

  for (const pt of partnerEntry.samples || []) {
    if (!Array.isArray(pt) || pt.length < 3) continue;
    const lat = Number(pt[0]);
    const lon = Number(pt[1]);
    const cum = Number(pt[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    partnerLatLngs.push([lat, lon]);

    const iy = Math.floor(lat / dLat);
    const ix = Math.floor(lon / dLon);
    const isShared = cum >= ignoreMiles - 1e-9 && mainCells.has(`${iy}:${ix}`);
    if (isShared) {
      currentSeg.push([lat, lon]);
    } else if (currentSeg.length > 0) {
      if (currentSeg.length >= 2) sharedSegments.push(currentSeg);
      currentSeg = [];
    }
  }
  if (currentSeg.length >= 2) sharedSegments.push(currentSeg);

  return { partnerLatLngs, sharedSegments };
}
