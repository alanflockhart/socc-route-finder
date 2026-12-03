// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  windAlignmentScore,
  windLabel,
  DIR_TO_BEARING,
  degreesToCompass,
  formatDateNice,
  computeRouteMatchScore,
  scoreSundayRoutes,
  renderWeatherStrip,
  selectPlannerDay,
} from '../weather.js';
import { setWeatherData, state } from '../state.js';

describe('DIR_TO_BEARING', () => {
  it('maps all 8 compass directions to correct bearings', () => {
    expect(DIR_TO_BEARING.N).toBe(0);
    expect(DIR_TO_BEARING.NE).toBe(45);
    expect(DIR_TO_BEARING.E).toBe(90);
    expect(DIR_TO_BEARING.SE).toBe(135);
    expect(DIR_TO_BEARING.S).toBe(180);
    expect(DIR_TO_BEARING.SW).toBe(225);
    expect(DIR_TO_BEARING.W).toBe(270);
    expect(DIR_TO_BEARING.NW).toBe(315);
    expect(Object.keys(DIR_TO_BEARING)).toHaveLength(8);
  });
});

describe('degreesToCompass', () => {
  it('converts cardinal, diagonal, and wrapping bearings', () => {
    expect(degreesToCompass(0)).toBe('N');
    expect(degreesToCompass(90)).toBe('E');
    expect(degreesToCompass(180)).toBe('S');
    expect(degreesToCompass(270)).toBe('W');
    expect(degreesToCompass(45)).toBe('NE');
    expect(degreesToCompass(360)).toBe('N');
    expect(degreesToCompass(315)).toBe('NW');
    expect(degreesToCompass(22)).toBe('N');
    expect(degreesToCompass(23)).toBe('NE');
  });
});

describe('windAlignmentScore', () => {
  it('returns 0 when no weather data', () => {
    expect(windAlignmentScore('N', null)).toBe(0);
    expect(windAlignmentScore('N', undefined)).toBe(0);
  });

  it('computes tailwind, headwind, crosswind, diagonal, and wrapping scores', () => {
    expect(windAlignmentScore('S', { windDir: 180 })).toBeCloseTo(1.0, 5);
    expect(windAlignmentScore('N', { windDir: 180 })).toBeCloseTo(-1.0, 5);
    expect(windAlignmentScore('E', { windDir: 180 })).toBeCloseTo(0, 5);
    expect(windAlignmentScore('SW', { windDir: 225 })).toBeCloseTo(1.0, 5);
    expect(windAlignmentScore('NE', { windDir: 315 })).toBeCloseTo(0, 5);
    expect(windAlignmentScore('UNKNOWN', { windDir: 180 })).toBeCloseTo(1.0, 5);
    expect(windAlignmentScore(null, { windDir: 0 })).toBeCloseTo(-1.0, 5);
  });
});

describe('windLabel', () => {
  it('returns expected wind classification labels and classes', () => {
    expect(windLabel(0.8)).toEqual({ text: 'Tailwind home', cls: 'pick-wind-tail' });
    expect(windLabel(0.7)).toEqual({ text: 'Mostly favourable', cls: 'pick-wind-favour' });
    expect(windLabel(0.25)).toEqual({ text: 'Crosswind', cls: 'pick-wind-cross' });
    expect(windLabel(-0.25)).toEqual({ text: 'Headwind home', cls: 'pick-wind-head' });
    expect(windLabel(-1.0)).toEqual({ text: 'Headwind home', cls: 'pick-wind-head' });
  });
});

describe('formatDateNice', () => {
  it('formats a valid date string nicely and returns original string if invalid', () => {
    expect(formatDateNice('2026-03-01')).toBe('1 March 2026');
    expect(formatDateNice('not-a-date')).toBe('not-a-date');
  });
});

describe('computeRouteMatchScore & scoreSundayRoutes', () => {
  it('computes higher match score for tailwind + target distance + cafe + un-ridden route', () => {
    const day = { windDir: 0 }; // Wind from N -> N outbound gets tailwind home
    const best = {
      route_name: 'Best',
      type: 'Road',
      direction: 'N',
      distance_miles: 40,
      cafe_name: 'Tea Room',
      last_ridden: '',
    };
    const worst = {
      route_name: 'Worst',
      type: 'Road',
      direction: 'S',
      distance_miles: 100,
      cafe_name: '',
      last_ridden: '10 Jan',
    };
    const bestScore = computeRouteMatchScore(best, day, 40);
    const worstScore = computeRouteMatchScore(worst, day, 40);
    expect(bestScore).toBe(99);
    expect(worstScore).toBeLessThan(40);

    const ranked = scoreSundayRoutes([worst, best], { sunday: day }, 40);
    expect(ranked.map((r) => r.route_name)).toEqual(['Best', 'Worst']);
  });
});

describe('renderWeatherStrip & selectPlannerDay accessibility', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="weatherStrip"></div>
      <h2 id="plannerHeading"></h2>
      <p id="plannerAdvice"></p>
      <div id="plannerPicksTitle"></div>
      <div id="plannerPicks"></div>
      <div id="plannerWeatherCard"></div>
    `;
    state.selectedDayIdx = null;
  });

  it('renders semantic <button> weather days with aria-pressed and updates on click', () => {
    const weather = {
      daily: [
        {
          date: '2026-03-01',
          dayName: 'Sunday',
          tempMax: 11,
          tempMin: 4,
          windSpeed: 12,
          windDir: 180,
          windDirLabel: 'S',
          rainProb: 10,
          icon: '☀️',
          desc: 'Clear',
        },
        {
          date: '2026-03-02',
          dayName: 'Monday',
          tempMax: 9,
          tempMin: 3,
          windSpeed: 15,
          windDir: 0,
          windDirLabel: 'N',
          rainProb: 20,
          icon: '🌤️',
          desc: 'Partly cloudy',
        },
      ],
    };
    weather.sunday = weather.daily[0];
    setWeatherData(weather);
    renderWeatherStrip(weather);

    const buttons = document.querySelectorAll('#weatherStrip button.weather-day');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('false');

    selectPlannerDay(1);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
  });
});
