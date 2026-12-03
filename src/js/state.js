import { CONFIG } from './config.js';

/* ════════════════════════════════════════════════════════════════════
   STATE — shared mutable state and data containers
   ════════════════════════════════════════════════════════════════════ */
export let allRoutes = [];
export let filteredRoutes = [];
export let allCafes = [];
export let weatherData = null;
export let openMaps = {};
export let filterTimer = null;
export let tracksIndex = null;
export let tracksIndexStatus = 'idle';
export let tracksIndexError = '';
export let routeOverlaps = new Map();

export function setAllRoutes(v) {
  allRoutes = v;
}
export function setFilteredRoutes(v) {
  filteredRoutes = v;
}
export function setAllCafes(v) {
  allCafes = v;
}
export function setWeatherData(v) {
  weatherData = v;
}
export function setFilterTimer(v) {
  filterTimer = v;
}
export function setTracksIndex(v) {
  tracksIndex = v;
}
export function setTracksIndexStatus(v) {
  tracksIndexStatus = v;
}
export function setTracksIndexError(v) {
  tracksIndexError = v;
}
export function setRouteOverlaps(v) {
  routeOverlaps = v;
}

export const state = {
  region: 'Cambridge Core',
  type: 'all',
  distMin: 0,
  distMax: 160,
  ascentMin: 0,
  ascentMax: 4000,
  directions: new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']),
  mapDisplay: 'all',
  excludeBusway: false,
  closureMode: 'closures',
  overlapEnabled: true,
  overlapOnly: false,
  overlapIgnoreMiles: 2,
  overlapWindowMiles: 5,
  overlapMode: 'contiguous',
  sort: 'name',
  targetDistance: CONFIG.TARGET_DISTANCE,
  selectedDayIdx: null,
  fmrPrefs: null,
};

/* ════════════════════════════════════════════════════════════════════
   PREFERENCES — persist filter settings across sessions
   ════════════════════════════════════════════════════════════════════ */
export const PREFS_KEY = 'socc_user_prefs';

export function savePrefs() {
  try {
    const prefs = {
      targetDistance: state.targetDistance,
      excludeBusway: state.excludeBusway,
      closureMode: state.closureMode,
      overlapEnabled: state.overlapEnabled,
      overlapOnly: state.overlapOnly,
      overlapIgnoreMiles: state.overlapIgnoreMiles,
      overlapWindowMiles: state.overlapWindowMiles,
      overlapMode: state.overlapMode,
      directions: [...state.directions],
      sort: state.sort,
      region: state.region,
      type: state.type,
      distMin: state.distMin,
      distMax: state.distMax,
      ascentMin: state.ascentMin,
      ascentMax: state.ascentMax,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch (e) {
    /* localStorage full or disabled */
  }
}
