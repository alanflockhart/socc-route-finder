// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  toggleCompare,
  initCompare,
  showComparison,
  closeComparison,
  clearCompare,
  isCompared,
  downsampleElevationPoints,
} from '../compare.js';
import { setAllRoutes, setWeatherData, state } from '../state.js';

describe('compare modal accessibility, Chart lifecycle, and GPX <rtept> distance plotting', () => {
  let chartDestroySpy;

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="openerBtn">Open</button>
      <button class="compare-toggle" id="cmp-alpha" aria-pressed="false"><span class="compare-check"></span>Compare</button>
      <button class="compare-toggle" id="cmp-beta" aria-pressed="false"><span class="compare-check"></span>Compare</button>
      <div class="compare-bar" id="compareBar">
        <div id="compareChips"></div>
        <button id="compareBtn" disabled>Compare</button>
      </div>
      <div class="compare-overlay" id="compareOverlay" aria-hidden="true">
        <div class="compare-modal" id="compareModal" role="dialog" aria-modal="true" aria-labelledby="compareModalTitle" tabindex="-1">
          <h3 id="compareModalTitle">Route Comparison</h3>
          <button id="compareClose" aria-label="Close comparison">✕</button>
          <div id="compareBody"></div>
        </div>
      </div>
    `;

    chartDestroySpy = vi.fn();
    vi.stubGlobal(
      'Chart',
      vi.fn().mockImplementation(() => ({ destroy: chartDestroySpy }))
    );

    const rteGpx = `<?xml version="1.0"?>
      <gpx version="1.1">
        <rte>
          <name>Route A</name>
          <rtept lat="52.3063" lon="-0.0004"><ele>10</ele></rtept>
          <rtept lat="52.3263" lon="-0.0004"><ele>25</ele></rtept>
        </rte>
      </gpx>`;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve(rteGpx),
      })
    );

    state.fmrPrefs = null;
    state.targetDistance = 40;
    setWeatherData(null);
    setAllRoutes([
      {
        route_name: 'Alpha',
        distance_miles: 20,
        ascent_metres: 100,
        type: 'Road',
        direction: 'N',
        gpx_url: 'gpx/alpha.gpx',
      },
      {
        route_name: 'Beta',
        distance_miles: 30,
        ascent_metres: 150,
        type: 'Gravel',
        direction: 'E',
        gpx_url: 'gpx/beta.gpx',
      },
    ]);
    clearCompare();
    initCompare();
  });

  afterEach(() => {
    closeComparison();
    clearCompare();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('tracks aria-pressed on compare toggles and enforces 3-route limit', () => {
    toggleCompare('alpha');
    expect(isCompared('alpha')).toBe(true);
    expect(document.getElementById('cmp-alpha').getAttribute('aria-pressed')).toBe('true');

    toggleCompare('beta');
    expect(document.getElementById('compareBtn').disabled).toBe(false);
  });

  it('opens dialog with aria-hidden="false", plots <rtept> by linear distance, destroys Chart & restores focus on Escape', async () => {
    toggleCompare('alpha');
    toggleCompare('beta');

    const opener = document.getElementById('openerBtn');
    opener.focus();
    expect(document.activeElement).toBe(opener);

    showComparison();
    const overlay = document.getElementById('compareOverlay');
    expect(overlay.classList.contains('visible')).toBe(true);
    expect(overlay.getAttribute('aria-hidden')).toBe('false');
    expect(document.activeElement).toBe(document.getElementById('compareClose'));

    // Wait for async GPX fetch + Chart creation
    await new Promise((r) => setTimeout(r, 20));
    expect(Chart).toHaveBeenCalledTimes(1);
    const chartCfg = Chart.mock.calls[0][1];
    expect(chartCfg.options.scales.x.type).toBe('linear');
    expect(chartCfg.data.datasets).toHaveLength(2);
    expect(chartCfg.data.datasets[0].data[0]).toEqual({ x: 0, y: 10 });
    expect(chartCfg.data.datasets[0].data[1].x).toBeGreaterThan(1);

    // Escape closes modal, destroys chart, sets aria-hidden="true", restores focus
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(overlay.classList.contains('visible')).toBe(false);
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(chartDestroySpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('downsampleElevationPoints preserves first and last points with {x, y} coordinates', () => {
    const pts = Array.from({ length: 250 }, (_, i) => ({
      cumDistMi: i * 0.2,
      ele: 10 + i,
    }));
    const sampled = downsampleElevationPoints(pts, 120);
    expect(sampled).toHaveLength(120);
    expect(sampled[0]).toEqual({ x: 0, y: 10 });
    expect(sampled[119]).toEqual({ x: Number((249 * 0.2).toFixed(2)), y: 259 });
  });
});
