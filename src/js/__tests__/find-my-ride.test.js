// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  scoreRouteForPrefs,
  applyFindMyRide,
  rescoreFindMyRide,
  initFindMyRide,
} from '../find-my-ride.js';
import { state, setAllRoutes, setFilteredRoutes, setWeatherData } from '../state.js';
import { setCardDeps, renderCards } from '../cards.js';

describe('find-my-ride scoring, speed usage & persistence', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <section class="find-ride" id="findMyRide">
        <button id="findRideToggle" aria-expanded="false"></button>
        <input id="fmrDist" value="40">
        <span id="fmrDistVal">40 mi</span>
        <input id="fmrTime" value="2">
        <span id="fmrTimeVal">2 hrs</span>
        <div class="find-ride-options" id="fmrCafe">
          <button class="find-ride-opt active" data-val="any"></button>
        </div>
        <div class="find-ride-options" id="fmrDifficulty">
          <button class="find-ride-opt active" data-val="moderate"></button>
        </div>
        <div class="find-ride-options" id="fmrType">
          <button class="find-ride-opt active" data-val="any"></button>
        </div>
        <div class="find-ride-options" id="fmrBusway">
          <button class="find-ride-opt active" data-val="any"></button>
        </div>
        <button id="fmrSearch">Find routes</button>
        <button id="fmrReset">Reset</button>
        <span id="fmrResultMsg"></span>
      </section>
      <select id="sortSelect"><option value="name">Name</option></select>
      <div id="routesGrid"></div>
      <div id="resultCount"></div>
      <div id="hero-total"></div>
      <div id="hero-road"></div>
    `;

    state.region = 'all';
    state.type = 'all';
    state.distMin = 0;
    state.distMax = 160;
    state.ascentMin = 0;
    state.ascentMax = 4000;
    state.directions = new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
    state.excludeBusway = false;
    state.sort = 'name';
    state.fmrPrefs = null;
    state.selectedDayIdx = 0;
    setCardDeps(vi.fn(), vi.fn());
    setWeatherData({
      daily: [
        {
          dayName: 'Sunday',
          tempMax: 12,
          windDir: 0,
          windDirLabel: 'N',
          windSpeed: 10,
          icon: '☀️',
        },
      ],
      sunday: {
        dayName: 'Sunday',
        tempMax: 12,
        windDir: 0,
        windDirLabel: 'N',
        windSpeed: 10,
        icon: '☀️',
      },
    });
  });

  it('uses route.recommended_speed_mph (with 15 mph fallback) and applies type/busway penalties', () => {
    const prefs = {
      distance: 40,
      timeHours: 2,
      cafe: 'any',
      difficulty: 'moderate',
      type: 'Road',
      busway: 'avoid',
    };
    const dayW = { windDir: 0 };

    const fastRoute = {
      route_name: 'Fast 20mph',
      type: 'Road',
      direction: 'N',
      distance_miles: 40,
      ascent_metres: 250,
      recommended_speed_mph: 20, // 40 / 20 = 2.0h exact match
      busway_segment: false,
    };
    const slowFallbackRoute = {
      route_name: 'Default 15mph',
      type: 'Road',
      direction: 'N',
      distance_miles: 40,
      ascent_metres: 250,
      recommended_speed_mph: 0, // falls back to 15 mph -> 2.67h
      busway_segment: false,
    };
    const wrongTypeBusway = {
      ...fastRoute,
      type: 'Gravel',
      busway_segment: true,
    };

    expect(scoreRouteForPrefs(fastRoute, prefs, dayW)).toBeGreaterThan(
      scoreRouteForPrefs(slowFallbackRoute, prefs, dayW)
    );
    expect(scoreRouteForPrefs(wrongTypeBusway, prefs, dayW)).toBeLessThan(15);
  });

  it('persists FMR scores across renderCards() and re-scores on weather day change and reset', () => {
    const routes = [
      {
        route_name: 'North Route',
        region: 'Cambridge Core',
        type: 'Road',
        direction: 'N',
        distance_miles: 40,
        ascent_metres: 250,
        recommended_speed_mph: 16,
      },
      {
        route_name: 'South Route',
        region: 'Cambridge Core',
        type: 'Road',
        direction: 'S',
        distance_miles: 40,
        ascent_metres: 250,
        recommended_speed_mph: 16,
      },
    ];
    setAllRoutes(routes);
    setFilteredRoutes(routes);

    initFindMyRide();
    applyFindMyRide({
      distance: 40,
      timeHours: 2.5,
      cafe: 'any',
      difficulty: 'moderate',
      type: 'any',
      busway: 'any',
    });

    const initialNorthScore = routes[0].fmrScore;
    expect(state.fmrPrefs).not.toBeNull();
    expect(initialNorthScore).toBeGreaterThan(routes[1].fmrScore);

    // Re-rendering cards directly preserves FMR score instead of overwriting it
    renderCards();
    const northCardScore = document.querySelector('#route-north-route .match-num').textContent;
    expect(northCardScore).toBe(`${initialNorthScore}%`);

    // Changing weather day and calling rescoreFindMyRide flips wind advantage to South Route
    setWeatherData({
      daily: [
        {
          dayName: 'Sunday',
          tempMax: 12,
          windDir: 0,
          windDirLabel: 'N',
          windSpeed: 10,
          icon: '☀️',
        },
        {
          dayName: 'Monday',
          tempMax: 12,
          windDir: 180,
          windDirLabel: 'S',
          windSpeed: 10,
          icon: '☀️',
        },
      ],
      sunday: {
        dayName: 'Sunday',
        tempMax: 12,
        windDir: 0,
        windDirLabel: 'N',
        windSpeed: 10,
        icon: '☀️',
      },
    });
    state.selectedDayIdx = 1;
    expect(rescoreFindMyRide()).toBe(true);
    expect(routes[1].fmrScore).toBeGreaterThan(routes[0].fmrScore);

    // Reset clears fmrPrefs & fmrScore
    document.getElementById('fmrReset').click();
    expect(state.fmrPrefs).toBeNull();
    expect(routes[0].fmrScore).toBeUndefined();
    expect(state.sort).toBe('name');
  });
});
