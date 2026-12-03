// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  matchesRouteFilters,
  sortRoutesList,
  parseLastRiddenDate,
  adjustFilterRanges,
  populateRegionDropdown,
} from '../filters.js';
import { state } from '../state.js';

function defaultState(overrides = {}) {
  return {
    region: 'all',
    type: 'all',
    distMin: 0,
    distMax: 200,
    ascentMin: 0,
    ascentMax: 5000,
    directions: new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']),
    excludeBusway: false,
    ...overrides,
  };
}

function makeRoute(overrides = {}) {
  return {
    route_name: 'Test Route',
    type: 'Road',
    distance_miles: '30',
    ascent_metres: '200',
    direction: 'N',
    region: 'Cambridge Core',
    busway_segment: false,
    ...overrides,
  };
}

describe('matchesRouteFilters — region', () => {
  it('passes all routes when region is "all"', () => {
    const fs = defaultState({ region: 'all' });
    expect(matchesRouteFilters(makeRoute({ region: 'Peak District' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ region: 'Cambridge Core' }), fs)).toBe(true);
  });

  it('filters by specific region', () => {
    const fs = defaultState({ region: 'Peak District' });
    expect(matchesRouteFilters(makeRoute({ region: 'Peak District' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ region: 'Cambridge Core' }), fs)).toBe(false);
  });

  it('defaults missing region to "Cambridge Core"', () => {
    const fs = defaultState({ region: 'Cambridge Core' });
    expect(matchesRouteFilters(makeRoute({ region: undefined }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ region: '' }), fs)).toBe(true);
  });
});

describe('matchesRouteFilters — type (strict case-insensitive)', () => {
  it('passes all types when type is "all"', () => {
    const fs = defaultState({ type: 'all' });
    expect(matchesRouteFilters(makeRoute({ type: 'Road' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ type: 'Gravel' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ type: 'MTB' }), fs)).toBe(true);
  });

  it('filters by specific type case-insensitively', () => {
    const fs = defaultState({ type: 'mtb' });
    expect(matchesRouteFilters(makeRoute({ type: 'MTB' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ type: 'Road' }), fs)).toBe(false);
  });

  it('excludes routes with missing/empty type when filtering by a specific type', () => {
    const fs = defaultState({ type: 'Road' });
    expect(matchesRouteFilters(makeRoute({ type: '' }), fs)).toBe(false);
    expect(matchesRouteFilters(makeRoute({ type: undefined }), fs)).toBe(false);
  });
});

describe('matchesRouteFilters — distance, ascent, direction, busway', () => {
  it('filters distance inclusively and treats non-numeric as 0', () => {
    const fs = defaultState({ distMin: 20, distMax: 50 });
    expect(matchesRouteFilters(makeRoute({ distance_miles: '30' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ distance_miles: '20' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ distance_miles: '50' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ distance_miles: '10' }), fs)).toBe(false);
    expect(matchesRouteFilters(makeRoute({ distance_miles: '60' }), fs)).toBe(false);
    expect(matchesRouteFilters(makeRoute({ distance_miles: 'N/A' }), fs)).toBe(false);
  });

  it('filters ascent inclusively', () => {
    const fs = defaultState({ ascentMin: 100, ascentMax: 500 });
    expect(matchesRouteFilters(makeRoute({ ascent_metres: '200' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ ascent_metres: '50' }), fs)).toBe(false);
    expect(matchesRouteFilters(makeRoute({ ascent_metres: '600' }), fs)).toBe(false);
  });

  it('normalises direction before checking set membership', () => {
    const fs = defaultState({ directions: new Set(['NW']) });
    expect(matchesRouteFilters(makeRoute({ direction: 'nw' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ direction: 'NW/SE' }), fs)).toBe(true);
    expect(matchesRouteFilters(makeRoute({ direction: 'E' }), fs)).toBe(false);
    expect(matchesRouteFilters(makeRoute({ direction: '' }), fs)).toBe(true);
  });

  it('excludes busway routes only when excludeBusway is true', () => {
    expect(
      matchesRouteFilters(
        makeRoute({ busway_segment: true }),
        defaultState({ excludeBusway: false })
      )
    ).toBe(true);
    expect(
      matchesRouteFilters(
        makeRoute({ busway_segment: true }),
        defaultState({ excludeBusway: true })
      )
    ).toBe(false);
    expect(
      matchesRouteFilters(
        makeRoute({ busway_segment: false }),
        defaultState({ excludeBusway: true })
      )
    ).toBe(true);
  });
});

describe('parseLastRiddenDate & sortRoutesList', () => {
  it('parses ISO dates, "10 Jan", "8 Feb", "22 Dec" with year wrap, and invalid strings', () => {
    const ref = new Date('2026-03-01T12:00:00Z');
    const dec = parseLastRiddenDate('22 Dec', ref);
    const jan = parseLastRiddenDate('10 Jan', ref);
    const feb = parseLastRiddenDate('8 Feb', ref);

    expect(dec).toBe(Date.UTC(2025, 11, 22));
    expect(jan).toBe(Date.UTC(2026, 0, 10));
    expect(feb).toBe(Date.UTC(2026, 1, 8));
    expect(feb).toBeGreaterThan(jan);
    expect(jan).toBeGreaterThan(dec);

    expect(parseLastRiddenDate('', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('Never', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('not-a-date', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('31 Feb', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('31 Feb 2026', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('Feb 30', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('2026-02-31', ref)).toBe(-Infinity);
    expect(parseLastRiddenDate('2024-06-01', ref)).toBe(Date.UTC(2024, 5, 1));
  });

  it('sorts routes chronologically by last_ridden across month/year boundaries', () => {
    const ref = new Date('2026-03-01T12:00:00Z');
    const routes = [
      { route_name: 'Old Dec', last_ridden: '22 Dec' },
      { route_name: 'Recent Feb', last_ridden: '8 Feb' },
      { route_name: 'Never Ridden', last_ridden: '' },
      { route_name: 'Mid Jan', last_ridden: '10 Jan' },
    ];
    const sorted = sortRoutesList(routes, 'last_ridden', ref);
    expect(sorted.map((r) => r.route_name)).toEqual([
      'Recent Feb',
      'Mid Jan',
      'Old Dec',
      'Never Ridden',
    ]);
  });

  it('sorts by name, distance, ascent, and fmr_score', () => {
    const routes = [
      { route_name: 'Beta', distance_miles: 30, ascent_metres: 200, fmrScore: 5 },
      { route_name: 'Alpha', distance_miles: 50, ascent_metres: 100, fmrScore: 10 },
      { route_name: 'Charlie', distance_miles: 20, ascent_metres: 300, fmrScore: 1 },
    ];
    expect(sortRoutesList(routes, 'name').map((r) => r.route_name)).toEqual([
      'Alpha',
      'Beta',
      'Charlie',
    ]);
    expect(sortRoutesList(routes, 'dist_asc').map((r) => r.distance_miles)).toEqual([20, 30, 50]);
    expect(sortRoutesList(routes, 'dist_desc').map((r) => r.distance_miles)).toEqual([50, 30, 20]);
    expect(sortRoutesList(routes, 'ascent').map((r) => r.ascent_metres)).toEqual([100, 200, 300]);
    expect(sortRoutesList(routes, 'fmr_score').map((r) => r.fmrScore)).toEqual([10, 5, 1]);
  });
});

describe('adjustFilterRanges & populateRegionDropdown', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <select id="regionSelect"></select>
      <input type="range" id="distMin" min="0" max="160" value="0">
      <span id="distMinVal">0 mi</span>
      <input type="range" id="distMax" min="0" max="160" value="160">
      <span id="distMaxVal">160 mi</span>
      <input type="range" id="ascentMin" min="0" max="4000" value="0">
      <span id="ascentMinVal">0 m</span>
      <input type="range" id="ascentMax" min="0" max="4000" value="4000">
      <span id="ascentMaxVal">4000 m</span>
    `;
    state.distMin = 0;
    state.distMax = 160;
    state.ascentMin = 0;
    state.ascentMax = 4000;
    state.region = 'Cambridge Core';
  });

  it('guards adjustFilterRanges([]) without producing -Infinity', () => {
    adjustFilterRanges([]);
    expect(state.distMax).toBe(160);
    expect(state.ascentMax).toBe(4000);
    expect(document.getElementById('distMax').max).toBe('160');
  });

  it('syncs distMin/distMax and ascentMin/ascentMax max ceilings', () => {
    adjustFilterRanges([
      { distance_miles: 84, ascent_metres: 1250 },
      { distance_miles: 30, ascent_metres: 400 },
    ]);
    expect(document.getElementById('distMax').max).toBe('90');
    expect(document.getElementById('distMin').max).toBe('90');
    expect(document.getElementById('ascentMax').max).toBe('1300');
    expect(document.getElementById('ascentMin').max).toBe('1300');
    expect(state.distMax).toBe(90);
    expect(state.ascentMax).toBe(1300);
  });

  it('deduplicates "Cambridge Core" in populateRegionDropdown', () => {
    populateRegionDropdown([
      { region: 'Cambridge Core' },
      { region: 'Cambridge Core' },
      { region: 'Mallorca' },
      { region: 'Peak District' },
    ]);
    const values = [...document.querySelectorAll('#regionSelect option')].map((o) => o.value);
    expect(values).toEqual(['Cambridge Core', 'Mallorca', 'Peak District', 'all']);
  });
});
