// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  normaliseIncidentGeometry,
  addClosuresToCardMap,
  loadMapClosures,
  _setClosureState,
} from '../closures.js';
import { state } from '../state.js';

describe('normaliseIncidentGeometry', () => {
  it('normalises Point geometry cleanly', () => {
    const res = normaliseIncidentGeometry({ type: 'Point', coordinates: [-0.0004, 52.3063] });
    expect(res).toEqual({
      midLat: 52.3063,
      midLon: -0.0004,
      latLngs: [],
      flatLatLngs: [[52.3063, -0.0004]],
    });
  });

  it('normalises LineString geometry cleanly', () => {
    const res = normaliseIncidentGeometry({
      type: 'LineString',
      coordinates: [
        [-0.01, 52.3],
        [0.0, 52.31],
        [0.01, 52.32],
      ],
    });
    expect(res.midLat).toBe(52.31);
    expect(res.midLon).toBe(0.0);
    expect(res.latLngs).toEqual([
      [52.3, -0.01],
      [52.31, 0.0],
      [52.32, 0.01],
    ]);
    expect(res.flatLatLngs).toHaveLength(3);
  });

  it('normalises MultiLineString geometry cleanly across sub-lines', () => {
    const res = normaliseIncidentGeometry({
      type: 'MultiLineString',
      coordinates: [
        [
          [-0.01, 52.3],
          [-0.005, 52.305],
        ],
        [
          [0.01, 52.32],
          [0.02, 52.33],
        ],
      ],
    });
    expect(res.latLngs).toHaveLength(2);
    expect(res.flatLatLngs).toHaveLength(4);
    expect(res.midLat).toBe(52.32);
    expect(res.midLon).toBe(0.01);
  });

  it('returns null for empty or invalid geometry', () => {
    expect(normaliseIncidentGeometry(null)).toBeNull();
    expect(normaliseIncidentGeometry({ type: 'LineString', coordinates: [] })).toBeNull();
  });
});

describe('addClosuresToCardMap', () => {
  beforeEach(() => {
    state.closureMode = 'all';
    const makeLayer = () => ({
      addTo: vi.fn().mockReturnThis(),
      bindPopup: vi.fn().mockReturnThis(),
      bindTooltip: vi.fn().mockReturnThis(),
      on: vi.fn().mockReturnThis(),
    });
    vi.stubGlobal('L', {
      divIcon: vi.fn((o) => o),
      marker: vi.fn(makeLayer),
      polyline: vi.fn(makeLayer),
    });
  });

  afterEach(() => {
    _setClosureState({ loaded: false, incidents: [] });
    vi.unstubAllGlobals();
  });

  it('matches MultiLineString and Point closures on a GPX-less card map fallback', () => {
    const multi = normaliseIncidentGeometry({
      type: 'MultiLineString',
      coordinates: [
        [
          [-0.5, 52.0],
          [-0.49, 52.01],
        ],
        [
          [-0.0004, 52.3063],
          [0.001, 52.307],
        ],
      ],
    });
    const pt = normaliseIncidentGeometry({
      type: 'Point',
      coordinates: [-0.0005, 52.3064],
    });

    _setClosureState({
      loaded: true,
      incidents: [
        {
          _isClosure: true,
          _desc: 'Road closed',
          _midLat: multi.midLat,
          _midLon: multi.midLon,
          _latLngs: multi.latLngs,
          _flatLatLngs: multi.flatLatLngs,
          properties: {},
        },
        {
          _isClosure: false,
          _desc: 'Point roadworks',
          _midLat: pt.midLat,
          _midLon: pt.midLon,
          _latLngs: pt.latLngs,
          _flatLatLngs: pt.flatLatLngs,
          properties: {},
        },
      ],
    });

    const mockMap = {
      eachLayer: vi.fn(),
      getBounds: () => ({ contains: () => true }),
      getCenter: () => ({ lat: 52.3063, lng: -0.0004 }),
    };

    addClosuresToCardMap(mockMap, { start_lat: 52.3063, start_lon: -0.0004 });
    // Glow + line for MultiLineString polyline; marker for Point incident
    expect(L.polyline).toHaveBeenCalledTimes(2);
    expect(L.marker).toHaveBeenCalledTimes(1);
  });

  it('adds zero layers when state.closureMode === "off" (direct call)', () => {
    const pt = normaliseIncidentGeometry({
      type: 'Point',
      coordinates: [-0.0005, 52.3064],
    });
    _setClosureState({
      loaded: true,
      incidents: [
        {
          _isClosure: true,
          _desc: 'Closed road',
          _midLat: pt.midLat,
          _midLon: pt.midLon,
          _latLngs: pt.latLngs,
          _flatLatLngs: pt.flatLatLngs,
          properties: {},
        },
      ],
    });
    state.closureMode = 'off';

    const mockMap = {
      eachLayer: vi.fn(),
      getBounds: () => ({ contains: () => true }),
      getCenter: () => ({ lat: 52.3063, lng: -0.0004 }),
    };

    addClosuresToCardMap(mockMap, { start_lat: 52.3063, start_lon: -0.0004 });
    expect(L.polyline).not.toHaveBeenCalled();
    expect(L.marker).not.toHaveBeenCalled();
  });

  it('adds zero layers to pending card maps when flushed after state.closureMode is set to "off"', async () => {
    const layerGroupInstance = { clearLayers: vi.fn(), addLayer: vi.fn() };
    const markerLayersAdded = [];
    const makeLayer = () => ({
      addTo: vi.fn((target) => {
        markerLayersAdded.push(target);
        return this;
      }),
      bindPopup: vi.fn().mockReturnThis(),
      bindTooltip: vi.fn().mockReturnThis(),
      on: vi.fn().mockReturnThis(),
    });

    vi.stubGlobal('L', {
      divIcon: vi.fn((o) => o),
      layerGroup: vi.fn(() => layerGroupInstance),
      marker: vi.fn(makeLayer),
      polyline: vi.fn(makeLayer),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          incidents: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [-0.0004, 52.3063] },
              properties: { iconCategory: 7, events: [{ description: 'Closed' }] },
            },
          ],
        }),
      })
    );

    _setClosureState({ loaded: false, incidents: [] });
    state.closureMode = 'closures';

    const pendingMap = {
      _soccRoute: { start_lat: 52.3063, start_lon: -0.0004 },
      eachLayer: vi.fn(),
      getBounds: () => ({ contains: () => true }),
      getCenter: () => ({ lat: 52.3063, lng: -0.0004 }),
    };

    // Queue map while closures still loading, then toggle closureMode off before fetch finishes
    addClosuresToCardMap(pendingMap, pendingMap._soccRoute);
    state.closureMode = 'off';

    await loadMapClosures();

    expect(markerLayersAdded).not.toContain(pendingMap);
  });
});
