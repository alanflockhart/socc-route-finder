// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  decodeXmlEntities,
  resampleSamples,
  parseGpxForIndex,
} from '../../../scripts/build-overlap-index.mjs';
import {
  matchRouteToTrackEntry,
  computeRouteOverlaps,
  getOverlapOverlaySegments,
  loadTracksIndex,
  clearTracksIndexCache,
} from '../overlap.js';
import { buildOverlapWarningHtml, buildCard } from '../cards.js';
import { matchesRouteFilters, recomputeOverlaps } from '../filters.js';
import {
  state,
  setAllRoutes,
  setTracksIndex,
  setTracksIndexStatus,
  setRouteOverlaps,
  routeOverlaps,
} from '../state.js';

function makeTrackSamples(startLat, startLon, count, stepLat = 0.00144, startMiles = 0) {
  const samples = [];
  for (let i = 0; i < count; i++) {
    const cum = Math.round((startMiles + i * 0.1) * 100) / 100;
    samples.push([Math.round((startLat + i * stepLat) * 1e5) / 1e5, startLon, cum]);
  }
  return samples;
}

describe('scripts/build-overlap-index.mjs', () => {
  it('decodes standard, decimal, hex XML entities and preserves CDATA literals', () => {
    expect(decodeXmlEntities('Johnson&apos;s &amp; Friends &lt;45&gt; &quot;OK&quot;')).toBe(
      'Johnson\'s & Friends <45> "OK"'
    );
    expect(decodeXmlEntities('Finchingfield  &#x1f4af; &#38;')).toBe('Finchingfield  💯 &');
    expect(decodeXmlEntities('<![CDATA[Raw &amp; <tag>]]> &amp; Outside')).toBe(
      'Raw &amp; <tag> & Outside'
    );
  });

  it('resamples segments linearly to <= 0.1 mi spacing and guards d1 === d0', () => {
    const rawPoints = [
      { lat: 52.3, lon: 0.0, cumMiles: 0 },
      { lat: 52.3, lon: 0.0, cumMiles: 0 }, // duplicate point (d1 === d0)
      { lat: 52.3072, lon: 0.0, cumMiles: 0.5 }, // 0.5 mi gap -> interpolated at 0.1..0.5
      { lat: 52.31, lon: 0.0, cumMiles: 0.73 },
    ];
    const samples = resampleSamples(rawPoints, 0.1);
    expect(samples[0]).toEqual([52.3, 0, 0]);
    expect(samples[samples.length - 1][2]).toBe(0.73);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i][2] - samples[i - 1][2]).toBeLessThanOrEqual(0.1001);
      expect(samples[i][2]).toBeGreaterThan(samples[i - 1][2]);
    }
  });

  it('parses <trkpt> with arbitrary attribute order, self-closing tags, <rtept> fallback, and ascent hysteresis', () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1">
        <metadata><name>Meta &amp; Fallback</name></metadata>
        <trk>
          <name>Test &apos;Track&apos; &#x1f4af;</name>
          <trkseg>
            <trkpt lon='-0.0004' lat='52.3063'><ele>10</ele></trkpt>
            <trkpt lon="-0.0004" lat="52.3100"><ele>15</ele></trkpt>
            <trkpt lat="52.3140" lon="-0.0004" />
          </trkseg>
        </trk>
      </gpx>`;

    const entry = parseGpxForIndex(gpx, 'COURSE_999111_Test.gpx');
    expect(entry).not.toBeNull();
    expect(entry.garminId).toBe('999111');
    expect(entry.name).toBe("Test 'Track' 💯");
    expect(entry.ascentMetres).toBe(5);
    expect(entry.samples.length).toBeGreaterThanOrEqual(5);

    const rteGpx = `<gpx><rte><name>Route Fallback</name>
      <rtept lon="0.1" lat="52.2" /><rtept lat="52.21" lon="0.1" />
    </rte></gpx>`;
    const rteEntry = parseGpxForIndex(rteGpx, 'custom.gpx');
    expect(rteEntry).not.toBeNull();
    expect(rteEntry.garminId).toBe('');
    expect(rteEntry.name).toBe('Route Fallback');

    expect(
      parseGpxForIndex(
        '<gpx><trk><trkseg><trkpt lat="52.3" lon="0"/></trkseg></trk></gpx>',
        'one.gpx'
      )
    ).toBeNull();
  });
});

describe('matchRouteToTrackEntry', () => {
  const index = {
    version: 1,
    routes: {
      'COURSE_417699358_JohnsonsOldHurst(27).gpx': {
        garminId: '417699358',
        name: "Johnson's Old Hurst (27)",
        samples: [],
      },
      'Space Route (10).gpx': {
        garminId: '777',
        name: 'Space Route (10)',
        samples: [],
      },
    },
  };

  it('matches GPX URLs across relative, Netlify, GitHub blob, Dropbox, and URL-encoded basenames', () => {
    const urls = [
      'gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      './gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      '/socc-route-finder/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      'public/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      'https://socc-route-finder.netlify.app/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      'https://github.com/alan/socc/blob/main/public/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      'https://www.dropbox.com/s/abc/COURSE_417699358_JohnsonsOldHurst(27).gpx?rlkey=xyz&dl=0',
    ];
    for (const gpx_url of urls) {
      expect(matchRouteToTrackEntry({ gpx_url }, index)?.garminId).toBe('417699358');
    }

    expect(
      matchRouteToTrackEntry({ gpx_url: '/gpx/Space%20Route%20(10).gpx?v=1#top' }, index)?.garminId
    ).toBe('777');
  });

  it('falls back to Garmin course ID when gpx_url is empty or Google Drive', () => {
    expect(
      matchRouteToTrackEntry(
        {
          gpx_url: '',
          garmin_link: 'https://connect.garmin.com/modern/course/417699358',
        },
        index
      )?.garminId
    ).toBe('417699358');

    expect(
      matchRouteToTrackEntry(
        {
          gpx_url: 'https://drive.google.com/file/d/abc123/view',
          garmin_link: 'https://connect.garmin.com/modern/course/777',
        },
        index
      )?.garminId
    ).toBe('777');
  });

  it('returns null safely on invalid inputs and resists prototype pollution keys', () => {
    expect(matchRouteToTrackEntry(null, index)).toBeNull();
    expect(matchRouteToTrackEntry({ gpx_url: 'gpx/__proto__.gpx' }, index)).toBeNull();
    expect(matchRouteToTrackEntry({ gpx_url: 'gpx/__proto__' }, index)).toBeNull();
    expect(matchRouteToTrackEntry({ gpx_url: 'gpx/constructor' }, index)).toBeNull();
    expect(matchRouteToTrackEntry({ gpx_url: 'gpx/a.gpx' }, null)).toBeNull();
  });
});

describe('computeRouteOverlaps', () => {
  it('suppresses initial rollout <= ignoreMiles and detects it when ignoreMiles = 0', () => {
    const sharedSamples = makeTrackSamples(52.3, -0.0, 21); // 0..2.0 mi
    const aTail = makeTrackSamples(52.33, -0.05, 50, 0.00144, 2.1);
    const bTail = makeTrackSamples(52.28, 0.05, 50, -0.00144, 2.1);

    const tracksIndex = {
      version: 1,
      routes: {
        'a.gpx': { garminId: '1', samples: [...sharedSamples, ...aTail] },
        'b.gpx': { garminId: '2', samples: [...sharedSamples, ...bTail] },
      },
    };
    const routes = [
      { route_name: 'Rollout A', gpx_url: 'gpx/a.gpx' },
      { route_name: 'Rollout B', gpx_url: 'gpx/b.gpx' },
    ];

    expect(
      computeRouteOverlaps(routes, tracksIndex, { ignoreMiles: 2, windowMiles: 1.5 }).size
    ).toBe(0);

    const atZero = computeRouteOverlaps(routes, tracksIndex, { ignoreMiles: 0, windowMiles: 1.5 });
    expect(atZero.get('rollout-a')?.[0].maxContiguousMiles).toBeGreaterThanOrEqual(1.8);
    expect(atZero.get('rollout-b')?.[0].partnerSlug).toBe('rollout-a');
  });

  it('supports contiguous vs cumulative modes and gap tolerance bridging', () => {
    // Two separate 3.5 mi shared segments separated by a 0.6 mi divergent detour
    const seg1 = makeTrackSamples(52.3, 0.0, 36, 0.00144, 2.0); // 2.0 -> 5.5 (3.5 mi)
    const gapA = makeTrackSamples(52.35, 0.1, 5, 0.00144, 5.6); // 5.6 -> 6.0 (divergent)
    const gapB = makeTrackSamples(52.35, -0.1, 5, 0.00144, 5.6);
    const seg2 = makeTrackSamples(52.38, 0.0, 36, 0.00144, 6.1); // 6.1 -> 9.6 (3.5 mi)

    const tracksIndex = {
      version: 1,
      routes: {
        'a.gpx': { garminId: '1', samples: [...seg1, ...gapA, ...seg2] },
        'b.gpx': { garminId: '2', samples: [...seg1, ...gapB, ...seg2] },
      },
    };
    const routes = [
      { route_name: 'Multi A', gpx_url: 'gpx/a.gpx' },
      { route_name: 'Multi B', gpx_url: 'gpx/b.gpx' },
    ];

    const contig = computeRouteOverlaps(routes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
      mode: 'contiguous',
    });
    expect(contig.size).toBe(0);

    const cumul = computeRouteOverlaps(routes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
      mode: 'cumulative',
    });
    const entry = cumul.get('multi-a')?.[0];
    expect(entry).toBeDefined();
    expect(entry.matchedWindows).toHaveLength(2);
    expect(entry.maxContiguousMiles).toBe(3.5);
    expect(entry.sharedMiles).toBe(7.0);
  });

  it('handles negative/NaN options, single-route catalogs, ignoreMiles > length, and sorting', () => {
    const base = makeTrackSamples(52.3, 0.0, 121); // 0..12.0 mi
    const pShort = makeTrackSamples(52.3, 0.0, 81); // 0..8.0 mi (6.0 after ignore=2)
    const pLong = makeTrackSamples(52.3, 0.0, 111); // 0..11.0 mi (9.0 after ignore=2)

    const tracksIndex = {
      version: 1,
      routes: {
        'base.gpx': { garminId: '1', samples: base },
        'short.gpx': { garminId: '2', samples: pShort },
        'long.gpx': { garminId: '3', samples: pLong },
      },
    };
    const routes = [
      { route_name: 'Base', gpx_url: 'gpx/base.gpx' },
      { route_name: 'Short', gpx_url: 'gpx/short.gpx' },
      { route_name: 'Long', gpx_url: 'gpx/long.gpx' },
    ];

    expect(computeRouteOverlaps([routes[0]], tracksIndex).size).toBe(0);
    expect(computeRouteOverlaps(routes, tracksIndex, { ignoreMiles: 100 }).size).toBe(0);

    const fallbackOpts = computeRouteOverlaps(routes, tracksIndex, {
      ignoreMiles: -5,
      windowMiles: Number.NaN,
      toleranceMetres: 120,
    });
    const baseOverlaps = fallbackOpts.get('base');
    expect(baseOverlaps?.map((p) => p.partnerSlug)).toEqual(['long', 'short']);
  });
});

describe('real public/data/gpx-tracks-index.json integration & performance', () => {
  it('loads the generated 85-route index, satisfies <= 0.1 mi spacing, and detects real overlaps quickly', () => {
    const indexPath = path.resolve(process.cwd(), 'public/data/gpx-tracks-index.json');
    const tracksIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8'));

    expect(tracksIndex.version).toBe(1);
    expect(tracksIndex.sampleSpacingMiles).toBe(0.1);
    const filenames = Object.keys(tracksIndex.routes);
    expect(filenames).toHaveLength(85);

    for (const file of filenames) {
      const entry = tracksIndex.routes[file];
      expect(entry.samples.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < entry.samples.length; i++) {
        const step = entry.samples[i][2] - entry.samples[i - 1][2];
        expect(step).toBeLessThanOrEqual(0.11);
      }
    }

    const all85Routes = filenames.map((f) => ({
      route_name: tracksIndex.routes[f].name || f,
      gpx_url: `gpx/${f}`,
    }));

    const t0 = performance.now();
    const map = computeRouteOverlaps(all85Routes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
      mode: 'contiguous',
    });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(1500);

    const subsetRoutes = [
      {
        route_name: 'Roastery 45',
        gpx_url: 'gpx/COURSE_253592722_TheRoastery(45-C).gpx',
      },
      {
        route_name: 'Roastery 47',
        gpx_url: 'gpx/COURSE_253630128-TheRoastery(47).gpx',
      },
      {
        route_name: 'Johnsons 27',
        gpx_url: 'gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx',
      },
      {
        route_name: 'Johnsons 43',
        gpx_url: 'gpx/COURSE_270755289-JohnsonsFarm(43).gpx',
      },
      {
        route_name: 'Rampton Clean 15',
        gpx_url: 'gpx/COURSE_425987558_RamptonHistonGravel(15).gpx',
      },
    ];
    const subMap = computeRouteOverlaps(subsetRoutes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
    });
    expect(subMap.get('roastery-45')?.some((p) => p.partnerSlug === 'roastery-47')).toBe(true);
    expect(subMap.get('johnsons-27')?.some((p) => p.partnerSlug === 'johnsons-43')).toBe(true);
    expect(subMap.has('rampton-clean-15')).toBe(false);
    expect(map.size).toBeGreaterThan(0);
  });
});

describe('loadTracksIndex & UI integration (filters + cards XSS)', () => {
  beforeEach(() => {
    clearTracksIndexCache();
    state.overlapEnabled = true;
    state.overlapOnly = false;
    state.overlapIgnoreMiles = 2;
    state.overlapWindowMiles = 5;
    state.overlapMode = 'contiguous';
    setAllRoutes([]);
    setTracksIndex(null);
    setTracksIndexStatus('idle');
    setRouteOverlaps(new Map());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('memoizes loadTracksIndex and returns null without console.error on 404 or network failure', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const payload = { version: 1, routes: { 'a.gpx': { garminId: '1', samples: [] } } };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    });
    vi.stubGlobal('fetch', fetchMock);

    const r1 = await loadTracksIndex('/data/gpx-tracks-index.json');
    const r2 = await loadTracksIndex('/data/gpx-tracks-index.json');
    expect(r1).toEqual(payload);
    expect(r2).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clearTracksIndexCache();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    expect(await loadTracksIndex('/data/missing.json')).toBeNull();

    clearTracksIndexCache();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));
    expect(await loadTracksIndex('/data/fail.json')).toBeNull();

    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('computes overlaps across allRoutes even when partner is filtered out', () => {
    const samples = makeTrackSamples(52.3, 0.0, 91); // 0..9.0 mi
    setTracksIndex({
      version: 1,
      routes: {
        'short.gpx': { garminId: '1', samples },
        'long.gpx': { garminId: '2', samples },
      },
    });
    const shortRoute = {
      route_name: 'Short Route',
      region: 'Cambridge Core',
      type: 'Road',
      distance_miles: 30,
      ascent_metres: 100,
      direction: 'N',
      gpx_url: 'gpx/short.gpx',
    };
    const longRoute = {
      route_name: 'Long Route',
      region: 'Cambridge Core',
      type: 'Road',
      distance_miles: 80,
      ascent_metres: 200,
      direction: 'N',
      gpx_url: 'gpx/long.gpx',
    };
    setAllRoutes([shortRoute, longRoute]);
    recomputeOverlaps();

    expect(routeOverlaps.get('short-route')?.[0].partnerSlug).toBe('long-route');

    const fsState = {
      region: 'Cambridge Core',
      type: 'Road',
      distMin: 0,
      distMax: 50,
      ascentMin: 0,
      ascentMax: 1000,
      directions: new Set(['N']),
      excludeBusway: false,
      overlapEnabled: true,
      overlapOnly: true,
    };
    expect(matchesRouteFilters(shortRoute, fsState, routeOverlaps)).toBe(true);
    expect(matchesRouteFilters(longRoute, fsState, routeOverlaps)).toBe(false);
  });

  it('escapes XSS in partner names and never renders NaN in buildOverlapWarningHtml / buildCard', () => {
    const html = buildOverlapWarningHtml([
      {
        partnerSlug: 'evil',
        partnerName: '<img src=x onerror="window.__xss=1">Evil Partner',
        sharedMiles: 10.2,
        maxContiguousMiles: Number.NaN,
      },
    ]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('NaN');
    expect(html).toContain('&lt;img src=x');
    expect(html).toContain('data-overlap="true"');

    const cardHtml = buildCard(
      {
        route_name: 'Clean Route',
        type: 'Road',
        distance_miles: 30,
        ascent_metres: 100,
      },
      0,
      {
        overlaps: [
          {
            partnerSlug: 'partner',
            partnerName: 'Partner Route',
            sharedMiles: 8.5,
            maxContiguousMiles: 6.2,
          },
        ],
      }
    );
    expect(cardHtml).toContain('Partner Route');
    expect(cardHtml).toContain('6.2 mi corridor');
  });

  it('bridges 0.3 mi IEEE-754 gaps, enforces exact windowMiles equality, supports fallback Map grid, and clears when disabled', () => {
    // Gap from 3.1 to 3.4 -> 3.4 - 3.1 = 0.30000000000000027 (must bridge under <= 0.3 + 1e-6)
    const partA = makeTrackSamples(52.3, 0.0, 12, 0.00144, 2.0); // 2.0..3.1
    const partB = makeTrackSamples(52.31728, 0.0, 37, 0.00144, 3.4); // 3.4..7.0
    const tracksIndex = {
      version: 1,
      routes: {
        'a.gpx': { garminId: '1', samples: [...partA, ...partB] },
        'b.gpx': { garminId: '2', samples: [...partA, ...partB] },
      },
    };
    const routes = [
      { route_name: 'Gap A', gpx_url: 'gpx/a.gpx' },
      { route_name: 'Gap B', gpx_url: 'gpx/b.gpx' },
    ];
    const bridged = computeRouteOverlaps(routes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
      mode: 'contiguous',
    });
    expect(bridged.get('gap-a')?.[0].maxContiguousMiles).toBe(5);
    expect(bridged.get('gap-a')?.[0].matchedWindows).toHaveLength(1);

    // Extreme small cellMetres triggers string-key fallback grid without 32-bit overflow
    const tiny = computeRouteOverlaps(routes, tracksIndex, {
      ignoreMiles: 2,
      windowMiles: 5,
      cellMetres: 0.0001,
    });
    expect(tiny.get('gap-a')?.[0].maxContiguousMiles).toBe(5);

    // buildOverlapWarningHtml cumulative mode & empty input
    expect(buildOverlapWarningHtml([])).toBe('');
    const cumulHtml = buildOverlapWarningHtml(
      [
        {
          partnerSlug: 'p1',
          partnerName: 'Alpha',
          sharedMiles: 7.4,
          maxContiguousMiles: 3.7,
        },
        {
          partnerSlug: 'p2',
          partnerName: 'Beta',
          sharedMiles: 5.1,
          maxContiguousMiles: 5.1,
        },
      ],
      { mode: 'cumulative' }
    );
    expect(cumulHtml).toContain('Overlaps 2 routes');
    expect(cumulHtml).toContain('7.4 mi shared');

    // recomputeOverlaps clears routeOverlaps when overlapEnabled is false
    setTracksIndex(tracksIndex);
    setAllRoutes(routes);
    state.overlapEnabled = true;
    recomputeOverlaps();
    expect(routeOverlaps.size).toBe(2);

    state.overlapEnabled = false;
    recomputeOverlaps();
    expect(routeOverlaps.size).toBe(0);
  });

  it('extracts partner polyline and shared corridor segments for map plotting', () => {
    const samples = Array.from({ length: 40 }, (_, i) => [
      52.3 + i * 0.002,
      -0.0004,
      Number((i * 0.15).toFixed(2)),
    ]);
    const tracksIndex = {
      routes: {
        'a.gpx': { garminId: '1', start: [52.3, -0.0004], samples },
        'b.gpx': { garminId: '2', start: [52.3, -0.0004], samples },
      },
    };
    const routeA = { route_name: 'Route A', gpx_url: 'gpx/a.gpx' };
    const routeB = { route_name: 'Route B', gpx_url: 'gpx/b.gpx' };

    const { partnerLatLngs, sharedSegments } = getOverlapOverlaySegments(
      routeA,
      routeB,
      tracksIndex,
      { ignoreMiles: 2 }
    );
    expect(partnerLatLngs.length).toBe(40);
    expect(sharedSegments.length).toBeGreaterThanOrEqual(1);
    expect(sharedSegments[0].length).toBeGreaterThan(2);
  });
});
