// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseCSV, smartSplit, fetchRoutes, fetchCafes } from '../api.js';
import { CONFIG } from '../config.js';

function createStorageMock() {
  let store = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
    clear: () => {
      store = {};
    },
  };
}

describe('parseCSV & smartSplit (RFC 4180 + numeric integrity)', () => {
  it('handles quoted headers with commas, escaped quotes "", embedded newlines, and CRLF', () => {
    const csv =
      '"Route Name","Distance Miles","Notes"\r\n' +
      '"Old ""Hurst"" Loop",27.5,"Line 1\nLine 2"\r\n';
    const rows = parseCSV(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0].route_name).toBe('Old "Hurst" Loop');
    expect(rows[0].distance_miles).toBe(27.5);
    expect(rows[0].notes).toBe('Line 1\nLine 2');
  });

  it('preserves numeric "1" and "0" instead of coercing globally to booleans', () => {
    const csv =
      'Route Name,New Routes Number,Ascent (per Garmin),Ridable,Busway Segment\n' +
      'Route One,1,0,yes,1\n' +
      'Route Zero,0,1,no,0\n';
    const rows = parseCSV(csv);
    expect(rows[0].route_number).toBe(1);
    expect(rows[0].ascent_metres).toBe(0);
    expect(rows[0].rideable).toBe(true);
    expect(rows[0].busway_segment).toBe(true);

    expect(rows[1].route_number).toBe(0);
    expect(rows[1].ascent_metres).toBe(1);
    expect(rows[1].rideable).toBe(false);
    expect(rows[1].busway_segment).toBe(false);
  });

  it('keeps cafe rating "1" as number 1 rather than boolean true', () => {
    const csv = 'Name,Rating,Lat,Long\nTea Room,1,52.3,0.1\n';
    const rows = parseCSV(csv, CONFIG.CAFE_COLUMN_MAP);
    expect(rows[0].rating).toBe(1);
    expect(rows[0].rating).not.toBe(true);
  });

  it('handles estimated_time minute rollover (1.999 -> "2 h")', () => {
    const csv = 'Route Name,Time\nFast Loop,1.999\nHalf Loop,1.5\n';
    const rows = parseCSV(csv);
    expect(rows[0].estimated_time).toBe('2 h');
    expect(rows[1].estimated_time).toBe('1 h 30 min');
  });

  it('smartSplit handles RFC 4180 escaped quotes', () => {
    expect(smartSplit('"a, ""b""",c')).toEqual(['a, "b"', 'c']);
  });
});

describe('fetchRoutes & fetchCafes', () => {
  const origDemo = CONFIG.USE_DEMO_DATA;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorageMock());
    CONFIG.USE_DEMO_DATA = false;
  });

  afterEach(() => {
    CONFIG.USE_DEMO_DATA = origDemo;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('filters unrideable routes, allows Gravel/MTB/Road/1, and normalises gpx_url', async () => {
    const csv =
      'Route Name,Ridable,gpx_url,Distance Miles\n' +
      'Valid Road,TRUE,gpx/road.gpx,30\n' +
      'Valid Gravel,gravel,https://socc-route-finder.netlify.app/gpx/gravel.gpx,25\n' +
      'Skipped Check,?Check cafe,gpx/skip.gpx,20\n' +
      'Skipped No,no,gpx/skip2.gpx,20\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () => Promise.resolve(csv),
      })
    );

    const routes = await fetchRoutes();
    expect(routes).toHaveLength(2);
    expect(routes[0].gpx_url).toBe('/socc-route-finder/gpx/road.gpx');
    expect(routes[1].gpx_url).toBe('/socc-route-finder/gpx/gravel.gpx');
  });

  it('re-normalises cached route gpx_url values on cache hit', async () => {
    localStorage.setItem(
      'socc_routes_cache',
      JSON.stringify({
        timestamp: Date.now(),
        data: [{ route_name: 'Cached', gpx_url: 'public/gpx/cached.gpx' }],
      })
    );
    const routes = await fetchRoutes();
    expect(routes[0].gpx_url).toBe('/socc-route-finder/gpx/cached.gpx');
  });

  it('fetchCafes filters out rows missing valid coordinates', async () => {
    const csv =
      'Name,Lat,Long,Rating\n' +
      'Valid Cafe,52.307,0.252,1\n' +
      'Zero Cafe,0,0,5\n' +
      'No Coords,,,4\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(csv),
      })
    );

    const cafes = await fetchCafes();
    expect(cafes).toHaveLength(1);
    expect(cafes[0].cafe_name).toBe('Valid Cafe');
    expect(cafes[0].rating).toBe(1);
  });
});
