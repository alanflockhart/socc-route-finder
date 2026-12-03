import { safe, normaliseDir, safeNum, slugify } from './utils.js';
import {
  state,
  allRoutes,
  filteredRoutes,
  setFilteredRoutes,
  filterTimer,
  setFilterTimer,
  PREFS_KEY,
  savePrefs,
  tracksIndex,
  setTracksIndex,
  tracksIndexStatus,
  setTracksIndexStatus,
  tracksIndexError,
  setTracksIndexError,
  routeOverlaps,
  setRouteOverlaps,
} from './state.js';
import { dbg } from './api.js';
import { renderCards } from './cards.js';
import { refreshMasterMap, getMasterMap, checkHash } from './map.js';
import { getSelectedDayWeather, renderRidePlannerForDay } from './weather.js';
import { updateClosureLayers } from './closures.js';
import { loadTracksIndex, clearTracksIndexCache, computeRouteOverlaps } from './overlap.js';

const MONTH_MAP = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function strictUtcMs(year, monthIdx, day) {
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return -Infinity;
  const ts = Date.UTC(year, monthIdx, day);
  if (Number.isNaN(ts)) return -Infinity;
  const d = new Date(ts);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== monthIdx || d.getUTCDate() !== day) {
    return -Infinity;
  }
  return ts;
}

/**
 * Parse a `last_ridden` string ("10 Jan", "2024-06-01", etc.) into UTC ms timestamp.
 * Returns -Infinity for empty, "Never", or unparseable values.
 */
export function parseLastRiddenDate(val, refDate = new Date()) {
  if (val === null || val === undefined || typeof val === 'boolean') return -Infinity;
  const s = String(val).trim();
  if (!s || /^never$/i.test(s)) return -Infinity;

  // ISO YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    return strictUtcMs(y, m, d);
  }

  // "10 Jan" or "10 January" or "10 Jan 2025"
  const dayMonthMatch = s.match(/^(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?$/);
  if (dayMonthMatch) {
    const day = parseInt(dayMonthMatch[1], 10);
    const monthIdx = MONTH_MAP[dayMonthMatch[2].toLowerCase()];
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      if (dayMonthMatch[3]) {
        return strictUtcMs(parseInt(dayMonthMatch[3], 10), monthIdx, day);
      }
      const refYear = refDate.getUTCFullYear();
      let ts = strictUtcMs(refYear, monthIdx, day);
      if (ts === -Infinity) return -Infinity;
      // Allow up to 7 days ahead for clock skew; otherwise assume prior year
      if (ts > refDate.getTime() + 7 * 86400000) {
        ts = strictUtcMs(refYear - 1, monthIdx, day);
      }
      return ts;
    }
  }

  // "Jan 10" or "Jan 10 2025"
  const monthDayMatch = s.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (monthDayMatch) {
    const monthIdx = MONTH_MAP[monthDayMatch[1].toLowerCase()];
    const day = parseInt(monthDayMatch[2], 10);
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      if (monthDayMatch[3]) {
        return strictUtcMs(parseInt(monthDayMatch[3], 10), monthIdx, day);
      }
      const refYear = refDate.getUTCFullYear();
      let ts = strictUtcMs(refYear, monthIdx, day);
      if (ts === -Infinity) return -Infinity;
      if (ts > refDate.getTime() + 7 * 86400000) {
        ts = strictUtcMs(refYear - 1, monthIdx, day);
      }
      return ts;
    }
  }

  // Fallback: full date strings containing a 4-digit year
  if (/\d{4}/.test(s)) {
    const parsed = Date.parse(s);
    if (!Number.isNaN(parsed)) return parsed;
  }

  return -Infinity;
}

/**
 * Pure filter predicate used by applyFilters() and unit tests.
 */
export function matchesRouteFilters(route, filterState = state, overlapsMap = routeOverlaps) {
  if (filterState.region !== 'all') {
    const routeRegion = route.region || 'Cambridge Core';
    if (routeRegion !== filterState.region) return false;
  }
  if (filterState.type !== 'all') {
    if (safe(route.type).toLowerCase() !== filterState.type.toLowerCase()) return false;
  }
  const d = parseFloat(route.distance_miles) || 0;
  if (d < filterState.distMin || d > filterState.distMax) return false;
  const a = parseFloat(route.ascent_metres) || 0;
  if (a < filterState.ascentMin || a > filterState.ascentMax) return false;
  const dir = normaliseDir(route.direction);
  if (dir && !filterState.directions.has(dir)) return false;
  if (filterState.excludeBusway && route.busway_segment === true) return false;
  if (filterState.overlapEnabled && filterState.overlapOnly) {
    const slug = safe(route.slug) || slugify(route.route_name);
    const matches = overlapsMap instanceof Map ? overlapsMap.get(slug) : null;
    if (!matches || matches.length === 0) return false;
  }
  return true;
}

/**
 * Pure route sorting comparator returning a new sorted array.
 */
export function sortRoutesList(routes, sortKey, refDate = new Date()) {
  return [...routes].sort((a, b) => {
    if (sortKey === 'fmr_score') return (b.fmrScore || 0) - (a.fmrScore || 0);
    if (sortKey === 'name') return safe(a.route_name).localeCompare(safe(b.route_name));
    if (sortKey === 'dist_asc') {
      return (safeNum(a.distance_miles) || 0) - (safeNum(b.distance_miles) || 0);
    }
    if (sortKey === 'dist_desc') {
      return (safeNum(b.distance_miles) || 0) - (safeNum(a.distance_miles) || 0);
    }
    if (sortKey === 'ascent') {
      return (safeNum(a.ascent_metres) || 0) - (safeNum(b.ascent_metres) || 0);
    }
    if (sortKey === 'last_ridden') {
      const da = parseLastRiddenDate(a.last_ridden, refDate);
      const db = parseLastRiddenDate(b.last_ridden, refDate);
      if (da === db) return safe(a.route_name).localeCompare(safe(b.route_name));
      return db - da;
    }
    return 0;
  });
}

/* ════════════════════════════════════════════════════════════════════
   OVERLAP INDEX & RECOMPUTATION (CATALOG-WIDE across allRoutes)
   ════════════════════════════════════════════════════════════════════ */
let _overlapLoadPromise = null;

function updateOverlapStatusUi() {
  const el = document.getElementById('overlapStatus');
  if (!el) return;
  el.classList.remove('is-error', 'is-warn');

  if (!state.overlapEnabled) {
    el.textContent = 'Overlap detection off';
    return;
  }
  if (tracksIndexStatus === 'loading') {
    el.textContent = 'Loading track overlap index…';
    return;
  }
  if (tracksIndexStatus === 'error') {
    el.classList.add('is-error');
    el.textContent = tracksIndexError || 'Overlap index unavailable';
    return;
  }
  if (tracksIndex) {
    const flaggedCount = routeOverlaps instanceof Map ? routeOverlaps.size : 0;
    const winLabel = Number.isFinite(state.overlapWindowMiles) ? state.overlapWindowMiles : 5;
    if (flaggedCount > 0) {
      el.classList.add('is-warn');
      el.textContent = `${flaggedCount} route${flaggedCount === 1 ? '' : 's'} with ≥ ${winLabel} mi overlap`;
    } else {
      el.textContent = `No overlaps ≥ ${winLabel} mi`;
    }
    return;
  }
  el.textContent = '';
}

function syncOverlapControlsFromState() {
  const overlapToggle = document.getElementById('overlapToggle');
  if (overlapToggle) overlapToggle.checked = Boolean(state.overlapEnabled);

  const overlapOnlyToggle = document.getElementById('overlapOnlyToggle');
  if (overlapOnlyToggle) {
    overlapOnlyToggle.checked = Boolean(state.overlapOnly);
    overlapOnlyToggle.disabled = !state.overlapEnabled;
  }

  const ignoreEl = document.getElementById('overlapIgnoreMiles');
  if (ignoreEl) ignoreEl.value = String(state.overlapIgnoreMiles);

  const customEl = document.getElementById('overlapWindowCustom');
  if (customEl) customEl.value = String(state.overlapWindowMiles);

  document.querySelectorAll('#overlapWindowPresets .overlap-win-btn').forEach((btn) => {
    const active = Number(btn.dataset.overlapWindow) === state.overlapWindowMiles;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  document.querySelectorAll('#overlapModeToggle .toggle-btn').forEach((btn) => {
    const active = btn.dataset.overlapMode === state.overlapMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  updateOverlapStatusUi();
}

export function recomputeOverlaps() {
  if (
    !state.overlapEnabled ||
    !tracksIndex ||
    !Array.isArray(allRoutes) ||
    allRoutes.length === 0
  ) {
    setRouteOverlaps(new Map());
    updateOverlapStatusUi();
    return;
  }

  const map = computeRouteOverlaps(allRoutes, tracksIndex, {
    ignoreMiles: state.overlapIgnoreMiles,
    windowMiles: state.overlapWindowMiles,
    mode: state.overlapMode,
  });
  setRouteOverlaps(map);
  updateOverlapStatusUi();
}

export async function ensureOverlapLoadedAndCompute({ retry = false } = {}) {
  if (!state.overlapEnabled) {
    recomputeOverlaps();
    return;
  }
  if (tracksIndex) {
    recomputeOverlaps();
    applyFilters();
    return;
  }
  if (tracksIndexStatus === 'error' && !retry) {
    updateOverlapStatusUi();
    return;
  }
  if (_overlapLoadPromise) {
    return _overlapLoadPromise;
  }

  if (retry) {
    clearTracksIndexCache();
  }

  setTracksIndexStatus('loading');
  setTracksIndexError('');
  updateOverlapStatusUi();

  _overlapLoadPromise = (async () => {
    try {
      const data = await loadTracksIndex();
      if (data && typeof data === 'object' && data.routes && typeof data.routes === 'object') {
        setTracksIndex(data);
        setTracksIndexStatus('ready');
        setTracksIndexError('');
        recomputeOverlaps();
        applyFilters();
      } else {
        setTracksIndex(null);
        setTracksIndexStatus('error');
        setTracksIndexError('Overlap index unavailable');
        setRouteOverlaps(new Map());
        dbg('Overlap index unavailable', false);
        updateOverlapStatusUi();
        applyFilters();
      }
    } finally {
      _overlapLoadPromise = null;
    }
  })();

  return _overlapLoadPromise;
}

/* ════════════════════════════════════════════════════════════════════
   FILTERING & SORTING
   ════════════════════════════════════════════════════════════════════ */
export function applyFilters() {
  if (allRoutes.length > 0) {
    const r0 = allRoutes[0];
    dbg(
      `First route: "${r0.route_name}" | type:"${r0.type}" | dir:"${r0.direction}" | dist:${r0.distance_miles}`
    );
    const dirVals = [...new Set(allRoutes.map((r) => String(r.direction || '')))];
    dbg(`All direction values in data: ${dirVals.join(', ')}`);
  }

  const filtered = allRoutes.filter((r) => matchesRouteFilters(r, state));
  const sorted = sortRoutesList(filtered, state.sort);

  setFilteredRoutes(sorted);

  dbg(`After filters: ${filteredRoutes.length} of ${allRoutes.length} routes visible`);
  refreshMasterMap();

  renderCards();
  updateCounts();
}

function debouncedFilter() {
  clearTimeout(filterTimer);
  setFilterTimer(setTimeout(applyFilters, 120));
}

function countActiveFilters() {
  let count = 0;
  if (state.type !== 'all') count++;
  if (state.distMin > 0) count++;
  const distMaxEl = document.getElementById('distMax');
  if (distMaxEl && state.distMax < parseInt(distMaxEl.max, 10)) count++;
  if (state.ascentMin > 0) count++;
  const ascentMaxEl = document.getElementById('ascentMax');
  if (ascentMaxEl && state.ascentMax < parseInt(ascentMaxEl.max, 10)) count++;
  if (state.directions.size < 8) count++;
  if (state.excludeBusway) count++;
  if (state.overlapEnabled && state.overlapOnly) count++;
  return count;
}

export function updateCounts() {
  const total = allRoutes.length;
  const shown = filteredRoutes.length;
  const resultEl = document.getElementById('resultCount');
  if (resultEl) resultEl.textContent = `${shown} of ${total}`;
  const heroTotal = document.getElementById('hero-total');
  if (heroTotal) heroTotal.textContent = total;
  const heroRoad = document.getElementById('hero-road');
  if (heroRoad) {
    heroRoad.textContent = allRoutes.filter((r) => safe(r.type).toLowerCase() === 'road').length;
  }
  const mtbEl = document.getElementById('hero-mtb');
  if (mtbEl) {
    mtbEl.textContent = allRoutes.filter((r) => safe(r.type).toLowerCase() === 'mtb').length;
  }
  const gravelEl = document.getElementById('hero-gravel');
  if (gravelEl) {
    gravelEl.textContent = allRoutes.filter((r) => safe(r.type).toLowerCase() === 'gravel').length;
  }

  const activeCount = countActiveFilters();
  const badge = document.getElementById('activeFilterCount');
  if (badge) {
    badge.textContent = activeCount;
    badge.style.display = activeCount > 0 ? '' : 'none';
  }
}

export function resetFilters() {
  state.type = 'all';
  const distMinSlider = document.getElementById('distMin');
  const distMaxSlider = document.getElementById('distMax');
  const ascentMinSlider = document.getElementById('ascentMin');
  const ascentMaxSlider = document.getElementById('ascentMax');
  const distCeil = parseInt(distMaxSlider?.max, 10) || 160;
  const ascentCeil = parseInt(ascentMaxSlider?.max, 10) || 4000;

  state.distMin = 0;
  state.distMax = distCeil;
  state.ascentMin = 0;
  state.ascentMax = ascentCeil;
  state.directions = new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
  state.mapDisplay = 'all';
  state.excludeBusway = false;
  state.closureMode = 'closures';
  state.overlapEnabled = true;
  state.overlapOnly = false;
  state.overlapIgnoreMiles = 2;
  state.overlapWindowMiles = 5;
  state.overlapMode = 'contiguous';
  state.fmrPrefs = null;
  allRoutes.forEach((r) => {
    delete r.fmrScore;
  });
  if (state.sort === 'fmr_score') {
    state.sort = 'name';
    const sortSel = document.getElementById('sortSelect');
    if (sortSel) sortSel.value = 'name';
  }
  const fmrMsg = document.getElementById('fmrResultMsg');
  if (fmrMsg) fmrMsg.textContent = '';

  try {
    localStorage.removeItem(PREFS_KEY);
  } catch (e) {
    /* ignore */
  }

  const masterMapInstance = getMasterMap();
  if (masterMapInstance) masterMapInstance._userMoved = false;

  if (distMinSlider) distMinSlider.value = 0;
  if (distMaxSlider) distMaxSlider.value = distCeil;
  if (ascentMinSlider) ascentMinSlider.value = 0;
  if (ascentMaxSlider) ascentMaxSlider.value = ascentCeil;

  const distMinVal = document.getElementById('distMinVal');
  if (distMinVal) distMinVal.textContent = '0 mi';
  const distMaxVal = document.getElementById('distMaxVal');
  if (distMaxVal) distMaxVal.textContent = distCeil + ' mi';
  const ascentMinVal = document.getElementById('ascentMinVal');
  if (ascentMinVal) ascentMinVal.textContent = '0 m';
  const ascentMaxVal = document.getElementById('ascentMaxVal');
  if (ascentMaxVal) ascentMaxVal.textContent = ascentCeil + ' m';

  const buswayToggle = document.getElementById('buswayToggle');
  if (buswayToggle) buswayToggle.checked = false;

  document.querySelectorAll('#closureModeToggle .toggle-btn').forEach((b) => {
    const active = b.dataset.val === 'closures';
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  updateClosureLayers();

  document
    .querySelectorAll('#dirChecks .compass-point')
    .forEach((btn) => btn.setAttribute('aria-pressed', 'true'));
  document.querySelectorAll('#typeToggle .toggle-btn').forEach((b) => {
    const active = b.dataset.val === 'all';
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach((b) => {
    const active = b.dataset.val === 'all';
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  syncOverlapControlsFromState();
  recomputeOverlaps();
  if (!tracksIndex && tracksIndexStatus === 'idle') {
    ensureOverlapLoadedAndCompute().catch(() => {});
  }

  applyFilters();
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);

    if (
      typeof prefs.targetDistance === 'number' &&
      prefs.targetDistance >= 10 &&
      prefs.targetDistance <= 130
    ) {
      state.targetDistance = prefs.targetDistance;
      const slider = document.getElementById('plannerDist');
      if (slider) slider.value = prefs.targetDistance;
      const label = document.getElementById('plannerDistVal');
      if (label) label.textContent = prefs.targetDistance + ' mi';
    }

    if (typeof prefs.distMin === 'number') {
      state.distMin = prefs.distMin;
    }
    if (typeof prefs.distMax === 'number') {
      state.distMax = prefs.distMax;
    }
    if (state.distMin > state.distMax) {
      state.distMin = state.distMax;
    }
    {
      const minEl = document.getElementById('distMin');
      if (minEl) minEl.value = state.distMin;
      const minLabel = document.getElementById('distMinVal');
      if (minLabel) minLabel.textContent = state.distMin + ' mi';
      const maxEl = document.getElementById('distMax');
      if (maxEl) maxEl.value = state.distMax;
      const maxLabel = document.getElementById('distMaxVal');
      if (maxLabel) maxLabel.textContent = state.distMax + ' mi';
    }

    if (typeof prefs.ascentMin === 'number') {
      state.ascentMin = prefs.ascentMin;
    }
    if (typeof prefs.ascentMax === 'number') {
      state.ascentMax = prefs.ascentMax;
    }
    if (state.ascentMin > state.ascentMax) {
      state.ascentMin = state.ascentMax;
    }
    {
      const minEl = document.getElementById('ascentMin');
      if (minEl) minEl.value = state.ascentMin;
      const minLabel = document.getElementById('ascentMinVal');
      if (minLabel) minLabel.textContent = state.ascentMin + ' m';
      const maxEl = document.getElementById('ascentMax');
      if (maxEl) maxEl.value = state.ascentMax;
      const maxLabel = document.getElementById('ascentMaxVal');
      if (maxLabel) maxLabel.textContent = state.ascentMax + ' m';
    }

    if (typeof prefs.excludeBusway === 'boolean') {
      state.excludeBusway = prefs.excludeBusway;
      const cb = document.getElementById('buswayToggle');
      if (cb) cb.checked = prefs.excludeBusway;
    }

    if (['off', 'closures', 'all'].includes(prefs.closureMode)) {
      state.closureMode = prefs.closureMode;
      document.querySelectorAll('#closureModeToggle .toggle-btn').forEach((b) => {
        const active = b.dataset.val === prefs.closureMode;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    }

    if (Array.isArray(prefs.directions) && prefs.directions.length > 0) {
      const valid = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      const dirs = prefs.directions.filter((d) => valid.includes(d));
      if (dirs.length > 0) {
        state.directions = new Set(dirs);
        document.querySelectorAll('#dirChecks .compass-point').forEach((btn) => {
          btn.setAttribute('aria-pressed', String(dirs.includes(btn.dataset.dir)));
        });
      }
    }

    if (typeof prefs.sort === 'string' && prefs.sort !== 'fmr_score') {
      state.sort = prefs.sort;
      const sel = document.getElementById('sortSelect');
      if (sel) sel.value = prefs.sort;
    }

    if (typeof prefs.region === 'string') {
      state.region = prefs.region;
      const el = document.getElementById('regionSelect');
      if (el) el.value = prefs.region;
    }
    if (typeof prefs.type === 'string') {
      state.type = prefs.type;
      document.querySelectorAll('#typeToggle .toggle-btn').forEach((b) => {
        const active = b.dataset.val === prefs.type;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    }

    if (typeof prefs.overlapEnabled === 'boolean') {
      state.overlapEnabled = prefs.overlapEnabled;
    }
    if (typeof prefs.overlapOnly === 'boolean') {
      state.overlapOnly = prefs.overlapOnly;
    }
    if (
      typeof prefs.overlapIgnoreMiles === 'number' &&
      Number.isFinite(prefs.overlapIgnoreMiles) &&
      prefs.overlapIgnoreMiles >= 0
    ) {
      state.overlapIgnoreMiles = prefs.overlapIgnoreMiles;
    }
    if (
      typeof prefs.overlapWindowMiles === 'number' &&
      Number.isFinite(prefs.overlapWindowMiles) &&
      prefs.overlapWindowMiles > 0
    ) {
      state.overlapWindowMiles = prefs.overlapWindowMiles;
    }
    if (prefs.overlapMode === 'contiguous' || prefs.overlapMode === 'cumulative') {
      state.overlapMode = prefs.overlapMode;
    }
    syncOverlapControlsFromState();
  } catch (e) {
    /* corrupt data — ignore */
  }
}

export function adjustFilterRanges(routes) {
  if (!Array.isArray(routes) || routes.length === 0) return;

  const maxDist =
    Math.ceil(Math.max(0, ...routes.map((r) => parseFloat(r.distance_miles) || 0)) / 10) * 10 ||
    160;
  const maxAscent =
    Math.ceil(Math.max(0, ...routes.map((r) => parseFloat(r.ascent_metres) || 0)) / 100) * 100 ||
    4000;

  const distMinEl = document.getElementById('distMin');
  const distMaxEl = document.getElementById('distMax');
  const ascentMinEl = document.getElementById('ascentMin');
  const ascentMaxEl = document.getElementById('ascentMax');

  if (distMinEl) distMinEl.max = maxDist;
  if (distMaxEl) {
    const oldMax = parseInt(distMaxEl.max, 10);
    distMaxEl.max = maxDist;
    if (state.distMax >= oldMax) {
      distMaxEl.value = maxDist;
      state.distMax = maxDist;
      const distMaxVal = document.getElementById('distMaxVal');
      if (distMaxVal) distMaxVal.textContent = maxDist + ' mi';
    }
  }
  if (state.distMin > state.distMax) {
    state.distMin = state.distMax;
    if (distMinEl) distMinEl.value = state.distMin;
    const distMinVal = document.getElementById('distMinVal');
    if (distMinVal) distMinVal.textContent = state.distMin + ' mi';
  }

  if (ascentMinEl) ascentMinEl.max = maxAscent;
  if (ascentMaxEl) {
    const oldMax = parseInt(ascentMaxEl.max, 10);
    ascentMaxEl.max = maxAscent;
    if (state.ascentMax >= oldMax) {
      ascentMaxEl.value = maxAscent;
      state.ascentMax = maxAscent;
      const ascentMaxVal = document.getElementById('ascentMaxVal');
      if (ascentMaxVal) ascentMaxVal.textContent = maxAscent + ' m';
    }
  }
  if (state.ascentMin > state.ascentMax) {
    state.ascentMin = state.ascentMax;
    if (ascentMinEl) ascentMinEl.value = state.ascentMin;
    const ascentMinVal = document.getElementById('ascentMinVal');
    if (ascentMinVal) ascentMinVal.textContent = state.ascentMin + ' m';
  }
}

export function populateRegionDropdown(routes) {
  const select = document.getElementById('regionSelect');
  if (!select) return;

  const regions = new Set();
  routes.forEach((r) => {
    const region = (r.region || '').trim();
    if (region && region !== 'Cambridge Core') regions.add(region);
  });

  const sorted = [...regions].sort((a, b) => a.localeCompare(b));

  select.innerHTML = '';
  const localOpt = document.createElement('option');
  localOpt.value = 'Cambridge Core';
  localOpt.textContent = 'Cambridge Core';
  select.appendChild(localOpt);

  sorted.forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  });

  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = 'All Regions';
  select.appendChild(allOpt);

  if (state.region && [...select.options].some((o) => o.value === state.region)) {
    select.value = state.region;
  } else {
    select.value = 'Cambridge Core';
    state.region = 'Cambridge Core';
  }
}

export function initControls() {
  loadPrefs();

  document.getElementById('regionSelect')?.addEventListener('change', (e) => {
    state.region = e.target.value;

    // Reset distance/ascent filters so routes in the new region aren't hidden
    const regionRoutes = allRoutes.filter((r) => {
      if (state.region === 'all') return true;
      return (r.region || 'Cambridge Core') === state.region;
    });
    if (regionRoutes.length > 0) {
      const maxDist =
        Math.ceil(Math.max(0, ...regionRoutes.map((r) => parseFloat(r.distance_miles) || 0)) / 10) *
          10 || 160;
      const maxAscent =
        Math.ceil(Math.max(0, ...regionRoutes.map((r) => parseFloat(r.ascent_metres) || 0)) / 100) *
          100 || 4000;
      state.distMin = 0;
      state.distMax = maxDist;
      state.ascentMin = 0;
      state.ascentMax = maxAscent;
      const distMinEl = document.getElementById('distMin');
      const distMaxEl = document.getElementById('distMax');
      const ascentMinEl = document.getElementById('ascentMin');
      const ascentMaxEl = document.getElementById('ascentMax');
      if (distMinEl) {
        distMinEl.max = maxDist;
        distMinEl.value = 0;
        const val = document.getElementById('distMinVal');
        if (val) val.textContent = '0 mi';
      }
      if (distMaxEl) {
        distMaxEl.max = maxDist;
        distMaxEl.value = maxDist;
        const val = document.getElementById('distMaxVal');
        if (val) val.textContent = maxDist + ' mi';
      }
      if (ascentMinEl) {
        ascentMinEl.max = maxAscent;
        ascentMinEl.value = 0;
        const val = document.getElementById('ascentMinVal');
        if (val) val.textContent = '0 m';
      }
      if (ascentMaxEl) {
        ascentMaxEl.max = maxAscent;
        ascentMaxEl.value = maxAscent;
        const val = document.getElementById('ascentMaxVal');
        if (val) val.textContent = maxAscent + ' m';
      }
    }

    // Reset map position so it re-fits to the new region
    const map = getMasterMap();
    if (map) map._userMoved = false;

    savePrefs();
    applyFilters();
  });

  document.querySelectorAll('#typeToggle .toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#typeToggle .toggle-btn').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      state.type = btn.dataset.val;
      savePrefs();
      applyFilters();
    });
  });

  ['distMin', 'distMax', 'ascentMin', 'ascentMax'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      let num = parseInt(e.target.value, 10) || 0;
      if (id === 'distMin' && num > state.distMax) {
        num = state.distMax;
        e.target.value = num;
      } else if (id === 'distMax' && num < state.distMin) {
        num = state.distMin;
        e.target.value = num;
      } else if (id === 'ascentMin' && num > state.ascentMax) {
        num = state.ascentMax;
        e.target.value = num;
      } else if (id === 'ascentMax' && num < state.ascentMin) {
        num = state.ascentMin;
        e.target.value = num;
      }
      const labelId = id + 'Val';
      const unit = id.startsWith('dist') ? ' mi' : ' m';
      const labelEl = document.getElementById(labelId);
      if (labelEl) labelEl.textContent = num + unit;
      state[id] = num;
      savePrefs();
      debouncedFilter();
    });
  });

  document.querySelectorAll('#dirChecks .compass-point').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pressed = btn.getAttribute('aria-pressed') === 'true';
      btn.setAttribute('aria-pressed', String(!pressed));
      const active = [
        ...document.querySelectorAll('#dirChecks .compass-point[aria-pressed="true"]'),
      ].map((b) => b.dataset.dir);
      state.directions = new Set(active);
      savePrefs();
      debouncedFilter();
    });
  });

  document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      state.mapDisplay = btn.dataset.val;
      refreshMasterMap();
    });
  });

  document.getElementById('buswayToggle')?.addEventListener('change', (e) => {
    state.excludeBusway = e.target.checked;
    savePrefs();
    applyFilters();
    const dayW = getSelectedDayWeather();
    if (dayW) renderRidePlannerForDay(dayW);
  });

  document.querySelectorAll('#closureModeToggle .toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#closureModeToggle .toggle-btn').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      state.closureMode = btn.dataset.val;
      savePrefs();
      updateClosureLayers();
    });
  });

  document.getElementById('sortSelect')?.addEventListener('change', (e) => {
    state.sort = e.target.value;
    savePrefs();
    applyFilters();
  });

  document.getElementById('overlapToggle')?.addEventListener('change', (e) => {
    state.overlapEnabled = e.target.checked;
    const onlyEl = document.getElementById('overlapOnlyToggle');
    if (onlyEl) onlyEl.disabled = !state.overlapEnabled;
    savePrefs();
    if (state.overlapEnabled && !tracksIndex) {
      ensureOverlapLoadedAndCompute({ retry: true }).catch(() => {});
    } else {
      recomputeOverlaps();
      applyFilters();
    }
  });

  document.getElementById('overlapOnlyToggle')?.addEventListener('change', (e) => {
    state.overlapOnly = e.target.checked;
    savePrefs();
    applyFilters();
  });

  const ignoreEl = document.getElementById('overlapIgnoreMiles');
  if (ignoreEl) {
    ignoreEl.addEventListener('input', (e) => {
      const raw = e.target.value;
      if (raw === '') {
        state.overlapIgnoreMiles = 0;
      } else {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) {
          e.target.value = '0';
          state.overlapIgnoreMiles = 0;
        } else {
          state.overlapIgnoreMiles = n;
        }
      }
      savePrefs();
      recomputeOverlaps();
      applyFilters();
    });
    ignoreEl.addEventListener('change', (e) => {
      const raw = String(e.target.value || '').trim();
      const n = Number(raw);
      if (raw === '' || !Number.isFinite(n)) {
        state.overlapIgnoreMiles = 2;
        e.target.value = '2';
      } else if (n < 0) {
        state.overlapIgnoreMiles = 0;
        e.target.value = '0';
      } else {
        state.overlapIgnoreMiles = n;
        e.target.value = String(n);
      }
      savePrefs();
      recomputeOverlaps();
      applyFilters();
    });
  }

  document.querySelectorAll('#overlapWindowPresets .overlap-win-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.overlapWindow);
      if (!Number.isFinite(val) || val <= 0) return;
      state.overlapWindowMiles = val;
      syncOverlapControlsFromState();
      savePrefs();
      recomputeOverlaps();
      applyFilters();
    });
  });

  const customWindowEl = document.getElementById('overlapWindowCustom');
  if (customWindowEl) {
    customWindowEl.addEventListener('input', (e) => {
      const raw = e.target.value;
      if (raw === '') return;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        e.target.value = '0';
        return;
      }
      if (n > 0) {
        state.overlapWindowMiles = n;
        document.querySelectorAll('#overlapWindowPresets .overlap-win-btn').forEach((btn) => {
          const active = Number(btn.dataset.overlapWindow) === n;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
        savePrefs();
        recomputeOverlaps();
        applyFilters();
      }
    });
    customWindowEl.addEventListener('change', (e) => {
      const raw = String(e.target.value || '').trim();
      const n = Number(raw);
      if (raw === '' || !Number.isFinite(n) || n <= 0) {
        const fallback = state.overlapWindowMiles > 0 ? state.overlapWindowMiles : 5;
        state.overlapWindowMiles = fallback;
        e.target.value = String(fallback);
      } else {
        state.overlapWindowMiles = n;
        e.target.value = String(n);
      }
      document.querySelectorAll('#overlapWindowPresets .overlap-win-btn').forEach((btn) => {
        const active = Number(btn.dataset.overlapWindow) === state.overlapWindowMiles;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      savePrefs();
      recomputeOverlaps();
      applyFilters();
    });
  }

  document.querySelectorAll('#overlapModeToggle .toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.overlapMode === 'cumulative' ? 'cumulative' : 'contiguous';
      state.overlapMode = mode;
      syncOverlapControlsFromState();
      savePrefs();
      recomputeOverlaps();
      applyFilters();
    });
  });

  syncOverlapControlsFromState();

  document.getElementById('resetBtn')?.addEventListener('click', resetFilters);

  const filterToggle = document.getElementById('filterToggle');
  filterToggle?.addEventListener('click', () => {
    const body = document.getElementById('sidebarBody');
    if (body) {
      const isOpen = body.classList.toggle('open');
      filterToggle.setAttribute('aria-expanded', String(isOpen));
    }
  });

  window.addEventListener('hashchange', () => checkHash());
}
