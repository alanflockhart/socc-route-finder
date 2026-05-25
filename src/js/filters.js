import { safe, normaliseDir, safeNum } from './utils.js';
import { state, allRoutes, filteredRoutes, setFilteredRoutes, filterTimer, setFilterTimer, PREFS_KEY, savePrefs } from './state.js';
import { dbg } from './api.js';
import { renderCards } from './cards.js';
import { refreshMasterMap, getMasterMap } from './map.js';
import { checkHash } from './map.js';
import { getSelectedDayWeather, renderRidePlannerForDay } from './weather.js';
import { updateClosureLayers } from './closures.js';
import { updateDefibLayer } from './defibs.js';

/* ════════════════════════════════════════════════════════════════════
   FILTERING & SORTING
   ════════════════════════════════════════════════════════════════════ */
export function applyFilters() {
  if (allRoutes.length > 0) {
    const r0 = allRoutes[0];
    dbg(`First route: "${r0.route_name}" | type:"${r0.type}" | dir:"${r0.direction}" | dist:${r0.distance_miles}`);
    const dirVals = [...new Set(allRoutes.map(r => String(r.direction || '')))];
    dbg(`All direction values in data: ${dirVals.join(', ')}`);
  }

  const filtered = allRoutes.filter(r => {
    if (state.region !== 'all') {
      const routeRegion = r.region || 'Cambridge Core';
      if (routeRegion !== state.region) return false;
    }
    if (state.type !== 'all' && r.type && r.type !== state.type) return false;
    const d = parseFloat(r.distance_miles) || 0;
    if (d < state.distMin || d > state.distMax) return false;
    const a = parseFloat(r.ascent_metres) || 0;
    if (a < state.ascentMin || a > state.ascentMax) return false;
    const dir = normaliseDir(r.direction);
    if (dir && !state.directions.has(dir)) return false;
    if (state.excludeBusway && r.busway_segment === true) return false;
    return true;
  });

  setFilteredRoutes(filtered);

  dbg(`After filters: ${filteredRoutes.length} of ${allRoutes.length} routes visible`);
  refreshMasterMap();

  filteredRoutes.sort((a, b) => {
    if (state.sort === 'fmr_score')  return (b.fmrScore||0) - (a.fmrScore||0);
    if (state.sort === 'name')       return safe(a.route_name).localeCompare(safe(b.route_name));
    if (state.sort === 'dist_asc')   return (a.distance_miles||0) - (b.distance_miles||0);
    if (state.sort === 'dist_desc')  return (b.distance_miles||0) - (a.distance_miles||0);
    if (state.sort === 'ascent')     return (a.ascent_metres||0) - (b.ascent_metres||0);
    if (state.sort === 'last_ridden') return (b.last_ridden||'').localeCompare(a.last_ridden||'');
    return 0;
  });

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
  if (distMaxEl && state.distMax < parseInt(distMaxEl.max)) count++;
  if (state.ascentMin > 0) count++;
  const ascentMaxEl = document.getElementById('ascentMax');
  if (ascentMaxEl && state.ascentMax < parseInt(ascentMaxEl.max)) count++;
  if (state.directions.size < 8) count++;
  if (state.excludeBusway) count++;
  return count;
}

export function updateCounts() {
  const total = allRoutes.length;
  const shown = filteredRoutes.length;
  document.getElementById('resultCount').textContent = `${shown} of ${total}`;
  document.getElementById('hero-total').textContent = total;
  document.getElementById('hero-road').textContent = allRoutes.filter(r => safe(r.type).toLowerCase() === 'road').length;
  const mtbEl = document.getElementById('hero-mtb');
  if (mtbEl) mtbEl.textContent = allRoutes.filter(r => safe(r.type).toLowerCase() === 'mtb').length;
  const gravelEl = document.getElementById('hero-gravel');
  if (gravelEl) gravelEl.textContent = allRoutes.filter(r => safe(r.type).toLowerCase() === 'gravel').length;

  const activeCount = countActiveFilters();
  const badge = document.getElementById('activeFilterCount');
  if (badge) {
    badge.textContent = activeCount;
    badge.style.display = activeCount > 0 ? '' : 'none';
  }
}

export function resetFilters() {
  state.type = 'all';
  const distMaxSlider = document.getElementById('distMax');
  const ascentMaxSlider = document.getElementById('ascentMax');
  const distCeil = parseInt(distMaxSlider?.max) || 160;
  const ascentCeil = parseInt(ascentMaxSlider?.max) || 4000;

  state.distMin = 0; state.distMax = distCeil;
  state.ascentMin = 0; state.ascentMax = ascentCeil;
  state.directions = new Set(['N','NE','E','SE','S','SW','W','NW']);
  state.mapDisplay = 'all';
  state.excludeBusway = false;
  state.closureMode = 'closures';
  state.showDefibs = false;
  const defibCb = document.getElementById('defibToggle');
  if (defibCb) defibCb.checked = false;
  updateDefibLayer();

  localStorage.removeItem(PREFS_KEY);

  const masterMapInstance = getMasterMap();
  if (masterMapInstance) masterMapInstance._userMoved = false;

  document.getElementById('distMin').value = 0;
  distMaxSlider.value = distCeil;
  document.getElementById('ascentMin').value = 0;
  ascentMaxSlider.value = ascentCeil;
  document.getElementById('distMinVal').textContent = '0 mi';
  document.getElementById('distMaxVal').textContent = distCeil + ' mi';
  document.getElementById('ascentMinVal').textContent = '0 m';
  document.getElementById('ascentMaxVal').textContent = ascentCeil + ' m';
  document.getElementById('buswayToggle').checked = false;
  document.querySelectorAll('#closureModeToggle .toggle-btn').forEach(b => b.classList.toggle('active', b.dataset.val === 'closures'));
  updateClosureLayers();
  document.querySelectorAll('#dirChecks .compass-point').forEach(btn => btn.setAttribute('aria-pressed', 'true'));
  document.querySelectorAll('#typeToggle .toggle-btn').forEach(b => b.classList.toggle('active', b.dataset.val === 'all'));
  document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach(b => b.classList.toggle('active', b.dataset.val === 'all'));

  applyFilters();
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);

    if (typeof prefs.targetDistance === 'number' && prefs.targetDistance >= 10 && prefs.targetDistance <= 130) {
      state.targetDistance = prefs.targetDistance;
      const slider = document.getElementById('plannerDist');
      if (slider) { slider.value = prefs.targetDistance; }
      const label = document.getElementById('plannerDistVal');
      if (label) label.textContent = prefs.targetDistance + ' mi';
    }

    if (typeof prefs.distMin === 'number') {
      state.distMin = prefs.distMin;
      const el = document.getElementById('distMin');
      if (el) el.value = prefs.distMin;
      const label = document.getElementById('distMinVal');
      if (label) label.textContent = prefs.distMin + ' mi';
    }
    if (typeof prefs.distMax === 'number') {
      state.distMax = prefs.distMax;
      const el = document.getElementById('distMax');
      if (el) el.value = prefs.distMax;
      const label = document.getElementById('distMaxVal');
      if (label) label.textContent = prefs.distMax + ' mi';
    }

    if (typeof prefs.ascentMin === 'number') {
      state.ascentMin = prefs.ascentMin;
      const el = document.getElementById('ascentMin');
      if (el) el.value = prefs.ascentMin;
      const label = document.getElementById('ascentMinVal');
      if (label) label.textContent = prefs.ascentMin + ' m';
    }
    if (typeof prefs.ascentMax === 'number') {
      state.ascentMax = prefs.ascentMax;
      const el = document.getElementById('ascentMax');
      if (el) el.value = prefs.ascentMax;
      const label = document.getElementById('ascentMaxVal');
      if (label) label.textContent = prefs.ascentMax + ' m';
    }

    if (typeof prefs.excludeBusway === 'boolean') {
      state.excludeBusway = prefs.excludeBusway;
      const cb = document.getElementById('buswayToggle');
      if (cb) cb.checked = prefs.excludeBusway;
    }

    if (typeof prefs.showDefibs === 'boolean') {
      state.showDefibs = prefs.showDefibs;
      const cb = document.getElementById('defibToggle');
      if (cb) cb.checked = prefs.showDefibs;
    }

    if (['off', 'closures', 'all'].includes(prefs.closureMode)) {
      state.closureMode = prefs.closureMode;
      document.querySelectorAll('#closureModeToggle .toggle-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.val === prefs.closureMode));
    }

    if (Array.isArray(prefs.directions) && prefs.directions.length > 0) {
      const valid = ['N','NE','E','SE','S','SW','W','NW'];
      const dirs = prefs.directions.filter(d => valid.includes(d));
      if (dirs.length > 0) {
        state.directions = new Set(dirs);
        document.querySelectorAll('#dirChecks .compass-point').forEach(btn => {
          btn.setAttribute('aria-pressed', String(dirs.includes(btn.dataset.dir)));
        });
      }
    }

    if (typeof prefs.sort === 'string') {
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
      document.querySelectorAll('#typeToggle .toggle-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.val === prefs.type));
    }
  } catch (e) { /* corrupt data — ignore */ }
}

export function adjustFilterRanges(routes) {
  const maxDist = Math.ceil(Math.max(...routes.map(r => parseFloat(r.distance_miles) || 0)) / 10) * 10 || 160;
  const maxAscent = Math.ceil(Math.max(...routes.map(r => parseFloat(r.ascent_metres) || 0)) / 100) * 100 || 4000;

  const distMaxEl = document.getElementById('distMax');
  const ascentMaxEl = document.getElementById('ascentMax');

  if (distMaxEl) {
    const oldMax = parseInt(distMaxEl.max);
    distMaxEl.max = maxDist;
    // If user hadn't manually lowered below the old max, track the new max
    if (state.distMax >= oldMax) {
      distMaxEl.value = maxDist;
      state.distMax = maxDist;
      document.getElementById('distMaxVal').textContent = maxDist + ' mi';
    }
  }
  if (ascentMaxEl) {
    const oldMax = parseInt(ascentMaxEl.max);
    ascentMaxEl.max = maxAscent;
    if (state.ascentMax >= oldMax) {
      ascentMaxEl.value = maxAscent;
      state.ascentMax = maxAscent;
      document.getElementById('ascentMaxVal').textContent = maxAscent + ' m';
    }
  }
}

export function populateRegionDropdown(routes) {
  const select = document.getElementById('regionSelect');
  if (!select) return;

  const regions = new Set();
  routes.forEach(r => {
    const region = (r.region || '').trim();
    if (region) regions.add(region);
  });

  const sorted = [...regions].sort((a, b) => a.localeCompare(b));

  select.innerHTML = '';
  const localOpt = document.createElement('option');
  localOpt.value = 'Cambridge Core';
  localOpt.textContent = 'Cambridge Core';
  select.appendChild(localOpt);

  sorted.forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  });

  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = 'All Regions';
  select.appendChild(allOpt);

  if (state.region && [...select.options].some(o => o.value === state.region)) {
    select.value = state.region;
  } else {
    select.value = 'Cambridge Core';
    state.region = 'Cambridge Core';
  }
}

export function initControls() {
  loadPrefs();

  document.getElementById('regionSelect').addEventListener('change', e => {
    state.region = e.target.value;

    // Reset distance/ascent filters so routes in the new region aren't hidden
    const regionRoutes = allRoutes.filter(r => {
      if (state.region === 'all') return true;
      return (r.region || 'Cambridge Core') === state.region;
    });
    if (regionRoutes.length > 0) {
      const maxDist = Math.ceil(Math.max(...regionRoutes.map(r => parseFloat(r.distance_miles) || 0)) / 10) * 10;
      const maxAscent = Math.ceil(Math.max(...regionRoutes.map(r => parseFloat(r.ascent_metres) || 0)) / 100) * 100;
      state.distMin = 0; state.distMax = maxDist;
      state.ascentMin = 0; state.ascentMax = maxAscent;
      const distMinEl = document.getElementById('distMin');
      const distMaxEl = document.getElementById('distMax');
      const ascentMinEl = document.getElementById('ascentMin');
      const ascentMaxEl = document.getElementById('ascentMax');
      if (distMinEl)   { distMinEl.value = 0; document.getElementById('distMinVal').textContent = '0 mi'; }
      if (distMaxEl)   { distMaxEl.max = maxDist; distMaxEl.value = maxDist; document.getElementById('distMaxVal').textContent = maxDist + ' mi'; }
      if (ascentMinEl) { ascentMinEl.value = 0; document.getElementById('ascentMinVal').textContent = '0 m'; }
      if (ascentMaxEl) { ascentMaxEl.max = maxAscent; ascentMaxEl.value = maxAscent; document.getElementById('ascentMaxVal').textContent = maxAscent + ' m'; }
    }

    // Reset map position so it re-fits to the new region
    const map = getMasterMap();
    if (map) map._userMoved = false;

    savePrefs();
    applyFilters();
  });

  document.querySelectorAll('#typeToggle .toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#typeToggle .toggle-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.type = btn.dataset.val;
      savePrefs();
      applyFilters();
    });
  });

  ['distMin','distMax','ascentMin','ascentMax'].forEach(id => {
    document.getElementById(id).addEventListener('input', e => {
      const v = e.target.value;
      const labelId = id + 'Val';
      const unit = id.startsWith('dist') ? ' mi' : ' m';
      document.getElementById(labelId).textContent = v + unit;
      state[id] = parseInt(v);
      savePrefs();
      debouncedFilter();
    });
  });

  document.querySelectorAll('#dirChecks .compass-point').forEach(btn => {
    btn.addEventListener('click', () => {
      const pressed = btn.getAttribute('aria-pressed') === 'true';
      btn.setAttribute('aria-pressed', String(!pressed));
      const active = [...document.querySelectorAll('#dirChecks .compass-point[aria-pressed="true"]')].map(b => b.dataset.dir);
      state.directions = new Set(active);
      savePrefs();
      debouncedFilter();
    });
  });

  document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#mapDisplayToggle .toggle-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.mapDisplay = btn.dataset.val;
      refreshMasterMap(); // full refresh including GPX tracks
    });
  });

  document.getElementById('buswayToggle').addEventListener('change', e => {
    state.excludeBusway = e.target.checked;
    savePrefs();
    applyFilters();
    const dayW = getSelectedDayWeather();
    if (dayW) renderRidePlannerForDay(dayW);
  });

  document.querySelectorAll('#closureModeToggle .toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#closureModeToggle .toggle-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.closureMode = btn.dataset.val;
      savePrefs();
      updateClosureLayers();
    });
  });

  document.getElementById('defibToggle')?.addEventListener('change', e => {
    state.showDefibs = e.target.checked;
    savePrefs();
    updateDefibLayer();
  });

  document.getElementById('sortSelect').addEventListener('change', e => {
    state.sort = e.target.value;
    savePrefs();
    applyFilters();
  });

  document.getElementById('resetBtn').addEventListener('click', resetFilters);

  document.getElementById('filterToggle').addEventListener('click', () => {
    const body = document.getElementById('sidebarBody');
    body.classList.toggle('open');
  });

  window.addEventListener('hashchange', () => checkHash());
}
