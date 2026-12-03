// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildCafePopupHtml,
  buildRoutePopupHtml,
  buildDemoElevationChart,
  initMap,
  switchView,
  leafletMaps,
} from '../map.js';
import { setAllCafes } from '../state.js';
import { _setClosureState } from '../closures.js';

describe('map popup XSS/URL safety', () => {
  it('blocks unsafe cafe website and garmin_link URLs and escapes popup fields', () => {
    const cafeHtml = buildCafePopupHtml({
      cafe_name: 'Tea <Room>',
      website: 'javascript:alert(1)',
    });
    expect(cafeHtml).not.toContain('javascript:');
    expect(cafeHtml).not.toContain('Visit website');

    const validCafeHtml = buildCafePopupHtml({
      cafe_name: 'Tea Room',
      website: 'https://tearoom.example.com',
    });
    expect(validCafeHtml).toContain('href="https://tearoom.example.com"');

    const routeHtml = buildRoutePopupHtml(
      {
        route_name: 'Loop',
        estimated_time: '<script>x</script>',
        direction: '<img src=x>',
        garmin_link: 'data:text/html,evil',
      },
      'loop'
    );
    expect(routeHtml).not.toContain('<script>');
    expect(routeHtml).not.toContain('data:text/html');
    expect(routeHtml).toContain('&lt;script&gt;x&lt;/script&gt;');
  });
});

describe('map GPX-less card overlays, estimated elevation label & tab a11y', () => {
  let gpxCallbacks;

  beforeEach(() => {
    gpxCallbacks = {};
    document.body.innerHTML = `
      <button id="tabList" class="view-tab active" aria-selected="true"></button>
      <button id="tabMap" class="view-tab" aria-selected="false"></button>
      <div id="listPanel"></div>
      <div id="masterMapPanel"><div id="masterMap"></div></div>
      <div id="map-no-gpx"></div>
      <div class="elevation-wrap">
        <div class="elevation-label">Elevation Profile</div>
        <canvas id="elev-no-gpx"></canvas>
      </div>
      <div id="map-bad-gpx"></div>
      <div class="elevation-wrap">
        <div class="elevation-label">Elevation Profile</div>
        <canvas id="elev-bad-gpx"></canvas>
      </div>
    `;

    const makeLayerStub = () => ({
      addTo: vi.fn().mockReturnThis(),
      bindPopup: vi.fn().mockReturnThis(),
      bindTooltip: vi.fn().mockReturnThis(),
      on: vi.fn().mockReturnThis(),
    });

    const mockMap = () => ({
      setView: vi.fn().mockReturnThis(),
      fitBounds: vi.fn().mockReturnThis(),
      invalidateSize: vi.fn(),
      once: vi.fn(),
      eachLayer: vi.fn(),
      getBounds: () => ({ contains: () => true }),
      getCenter: () => ({ lat: 52.3063, lng: -0.0004 }),
    });

    const MockGPX = vi.fn().mockImplementation(function () {
      const inst = {
        on(ev, cb) {
          gpxCallbacks[ev] = cb;
          return inst;
        },
        addTo: vi.fn().mockReturnThis(),
      };
      return inst;
    });

    vi.stubGlobal('L', {
      map: vi.fn(mockMap),
      tileLayer: vi.fn(makeLayerStub),
      divIcon: vi.fn((opts) => opts),
      icon: vi.fn((opts) => opts),
      marker: vi.fn(makeLayerStub),
      polyline: vi.fn(makeLayerStub),
      layerGroup: vi.fn(() => ({ clearLayers: vi.fn(), addTo: vi.fn() })),
      GPX: MockGPX,
    });

    vi.stubGlobal(
      'Chart',
      vi.fn().mockImplementation(() => ({ destroy: vi.fn() }))
    );

    setAllCafes([{ cafe_name: 'Hardwick Cafe', lat: 52.21, lon: 0.01 }]);
    _setClosureState({ loaded: true, incidents: [] });
  });

  afterEach(() => {
    delete leafletMaps['no-gpx'];
    delete leafletMaps['bad-gpx'];
    vi.unstubAllGlobals();
  });

  it('labels estimated elevation charts honestly and deterministically', () => {
    buildDemoElevationChart('no-gpx', { ascent_metres: 120 });
    const label = document
      .querySelector('#elev-no-gpx')
      .closest('.elevation-wrap')
      .querySelector('.elevation-label');
    expect(label.textContent).toBe('Estimated Elevation Profile (no GPX data)');
    expect(Chart).toHaveBeenCalledTimes(1);
    const dataset = Chart.mock.calls[0][1].data.datasets[0];
    expect(dataset.borderDash).toEqual([4, 4]);
  });

  it('renders cafes on card maps without gpx_url and handles L.GPX error cleanly', () => {
    initMap('no-gpx', {
      route_name: 'No GPX',
      start_lat: 52.3063,
      start_lon: -0.0004,
      distance_miles: 20,
      gpx_url: '',
    });
    // Start marker + 1 cafe marker
    expect(L.marker).toHaveBeenCalledTimes(2);

    initMap('bad-gpx', {
      route_name: 'Bad GPX',
      start_lat: 52.3063,
      start_lon: -0.0004,
      distance_miles: 20,
      gpx_url: 'gpx/missing.gpx',
    });
    expect(typeof gpxCallbacks.error).toBe('function');
    gpxCallbacks.error();
    const label = document
      .querySelector('#elev-bad-gpx')
      .closest('.elevation-wrap')
      .querySelector('.elevation-label');
    expect(label.textContent).toBe('Estimated Elevation Profile (no GPX data)');
  });

  it('updates aria-selected on view tabs in switchView', () => {
    switchView('map');
    expect(document.getElementById('tabList').getAttribute('aria-selected')).toBe('false');
    expect(document.getElementById('tabMap').getAttribute('aria-selected')).toBe('true');

    switchView('list');
    expect(document.getElementById('tabList').getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('tabMap').getAttribute('aria-selected')).toBe('false');
  });
});
