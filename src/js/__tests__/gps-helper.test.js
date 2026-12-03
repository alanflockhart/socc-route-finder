// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseGpxText } from '../gpx-parser.js';
import {
  extractGpxCoordinates,
  parseCoordinateInput,
  attachMapPicker,
  COORDINATE_INSTRUCTIONS,
  renderCoordinateInstructionsHtml,
} from '../gps-helper.js';

function createMockLeaflet({ withDivIcon = true, withDragging = true } = {}) {
  const mapHandlers = {};
  const markers = [];

  const createMarker = (latlng, options = {}) => {
    let pos = Array.isArray(latlng)
      ? { lat: latlng[0], lng: latlng[1] }
      : { lat: latlng.lat, lng: latlng.lng ?? latlng.lon };
    const markerHandlers = {};
    let addedToMap = null;
    let removed = false;
    let currentIcon = options.icon || null;
    let draggingEnabled = Boolean(options.draggable);

    const marker = {
      options,
      addTo: vi.fn((targetMap) => {
        addedToMap = targetMap;
        removed = false;
        return marker;
      }),
      setLatLng: vi.fn((next) => {
        pos = Array.isArray(next)
          ? { lat: next[0], lng: next[1] }
          : { lat: next.lat, lng: next.lng ?? next.lon };
        return marker;
      }),
      getLatLng: vi.fn(() => ({ ...pos })),
      setIcon: vi.fn((icon) => {
        currentIcon = icon;
        return marker;
      }),
      on: vi.fn((ev, cb) => {
        markerHandlers[ev] = markerHandlers[ev] || [];
        markerHandlers[ev].push(cb);
        return marker;
      }),
      off: vi.fn((ev, cb) => {
        if (!markerHandlers[ev]) return marker;
        markerHandlers[ev] = cb ? markerHandlers[ev].filter((fn) => fn !== cb) : [];
        return marker;
      }),
      remove: vi.fn(() => {
        removed = true;
        addedToMap = null;
        return marker;
      }),
      ...(withDragging
        ? {
            dragging: {
              enable: vi.fn(() => {
                draggingEnabled = true;
              }),
              disable: vi.fn(() => {
                draggingEnabled = false;
              }),
            },
          }
        : {}),
      _emitDragEnd(lat, lng, useTarget = true) {
        pos = { lat, lng };
        const event = useTarget ? { target: marker } : {};
        (markerHandlers.dragend || []).forEach((cb) => cb(event));
      },
      _isRemoved: () => removed,
      _getMap: () => addedToMap,
      _getIcon: () => currentIcon,
      _isDraggingEnabled: () => draggingEnabled,
      _dragListenerCount: () => (markerHandlers.dragend || []).length,
    };

    markers.push(marker);
    return marker;
  };

  const map = {
    on: vi.fn((ev, cb) => {
      mapHandlers[ev] = mapHandlers[ev] || [];
      mapHandlers[ev].push(cb);
      return map;
    }),
    off: vi.fn((ev, cb) => {
      if (!mapHandlers[ev]) return map;
      mapHandlers[ev] = cb ? mapHandlers[ev].filter((fn) => fn !== cb) : [];
      return map;
    }),
    removeLayer: vi.fn((layer) => {
      if (layer && typeof layer.remove === 'function') layer.remove();
      return map;
    }),
    _emitClick(lat, lng, useLonKey = false) {
      const latlng = useLonKey ? { lat, lon: lng } : { lat, lng };
      (mapHandlers.click || []).forEach((cb) => cb({ latlng }));
    },
    _clickListenerCount: () => (mapHandlers.click || []).length,
  };

  const L = {
    marker: vi.fn((latlng, opts) => createMarker(latlng, opts)),
    ...(withDivIcon
      ? {
          divIcon: vi.fn((opts) => ({ ...opts, _isDivIcon: true })),
        }
      : {}),
    _markers: markers,
  };

  return { L, map };
}

describe('extractGpxCoordinates', () => {
  it('handles null, undefined, non-object, and empty parsed GPX safely', () => {
    const empty = { start: null, end: null, waypoints: [], direction: '' };
    expect(extractGpxCoordinates(null)).toEqual(empty);
    expect(extractGpxCoordinates(undefined)).toEqual(empty);
    expect(extractGpxCoordinates('not-an-object')).toEqual(empty);
    expect(extractGpxCoordinates(42)).toEqual(empty);
    expect(extractGpxCoordinates({})).toEqual(empty);
    expect(extractGpxCoordinates({ points: [] })).toEqual(empty);
  });

  it('extracts and rounds coordinates to 6 decimals and normalises -0 to 0', () => {
    const res = extractGpxCoordinates({
      start: { lat: 52.30632008984685, lon: -0.0000001 },
      end: { lat: -0.0000002, lon: -0.00125921331346035 },
      waypoints: [
        { name: 'Tea & Cake\u0000 ', lat: 52.12345678, lon: -0.0000004, type: ' FOOD \n' },
      ],
      directionFromHQ: ' nw / w ',
    });

    expect(res.start).toEqual({ lat: 52.30632, lon: 0 });
    expect(Object.is(res.start.lon, 0)).toBe(true);
    expect(res.end).toEqual({ lat: 0, lon: -0.001259 });
    expect(Object.is(res.end.lat, 0)).toBe(true);
    expect(res.waypoints).toEqual([
      {
        name: 'Tea & Cake',
        lat: 52.123457,
        lon: 0,
        type: 'FOOD',
        role: 'cafe',
      },
    ]);
    expect(Object.is(res.waypoints[0].lon, 0)).toBe(true);
    expect(res.direction).toBe('NW');
  });

  it('falls back to points[0] and points[last] when start/end are missing, and rejects invalid coords', () => {
    const withPoints = extractGpxCoordinates({
      points: [
        { lat: 95, lon: 200 },
        { lat: 52.3063, lon: -0.0004 },
        { lat: 52.4, lon: 0.1 },
        { lat: NaN, lon: 0 },
      ],
      direction: ' se ',
    });
    expect(withPoints.start).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(withPoints.end).toEqual({ lat: 52.4, lon: 0.1 });
    expect(withPoints.direction).toBe('SE');

    const invalidExplicit = extractGpxCoordinates({
      start: { lat: 95, lon: 200 },
      end: { lat: 52.3, lon: -181 },
      points: [
        { lat: 52.3, lon: 0 },
        { lat: 52.4, lon: 0.1 },
      ],
      waypoints: [
        { name: 'Bad Lat', lat: 91, lon: 0, type: 'FOOD' },
        { name: 'Bad Lon', lat: 52.3, lon: 181, type: 'WATER' },
        { name: 'NaN Wpt', lat: NaN, lon: 0, type: 'FOOD' },
        { name: 'Good Stop', lat: 52.31, lon: 0.02, type: 'CAFE' },
      ],
    });
    expect(invalidExplicit.start).toBeNull();
    expect(invalidExplicit.end).toBeNull();
    expect(invalidExplicit.waypoints).toEqual([
      { name: 'Good Stop', lat: 52.31, lon: 0.02, type: 'CAFE', role: 'cafe' },
    ]);
  });

  it('maps explicit waypoint types and generic/empty-type name heuristics accurately', () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1">
        <wpt lat="52.10" lon="0.10"><name>Food Stop</name><type>FOOD</type></wpt>
        <wpt lat="52.11" lon="0.11"><name>Coffee Barn</name><type>Coffee</type></wpt>
        <wpt lat="52.12" lon="0.12"><name>Hydrate</name><type>SPORTS DRINK</type></wpt>
        <wpt lat="52.13" lon="0.13"><name>Tap</name><type>WATER</type></wpt>
        <wpt lat="52.14" lon="0.14"><name>The Swan</name><type>FIRST AID</type></wpt>
        <wpt lat="52.15" lon="0.15"><name>Club House</name><type>AID STATION</type></wpt>
        <wpt lat="52.16" lon="0.16"><name>Med Tent</name><type>Medical</type></wpt>
        <wpt lat="52.17" lon="0.17"><name>Cafe</name><type>GENERIC</type></wpt>
        <wpt lat="52.18" lon="0.18"><name>Turn Left</name><type>INFO</type></wpt>
        <wpt lat="52.19" lon="0.19"><name>Split</name><type>MILE MARKER</type></wpt>
        <wpt lat="52.20" lon="0.20"><name>Poppys Tea Room</name></wpt>
        <wpt lat="52.21" lon="0.21"><name>Village Bakery</name></wpt>
        <wpt lat="52.22" lon="0.22"><name>Drinking Water Tap</name></wpt>
        <wpt lat="52.23" lon="0.23"><name>First Aid Post</name></wpt>
        <wpt lat="52.24" lon="0.24"><name>Village Hall</name></wpt>
        <wpt lat="52.25" lon="0.25"><name>Scaffold Yard</name><type>GENERIC</type></wpt>
        <wpt lat="52.26" lon="0.26"><name>scaffold</name></wpt>
        <trk><trkseg>
          <trkpt lat="52.3063" lon="-0.0004"/>
          <trkpt lat="52.3563" lon="0.0500"/>
        </trkseg></trk>
      </gpx>`;

    const extracted = extractGpxCoordinates(parseGpxText(gpx));
    expect(extracted.waypoints.map((w) => [w.name, w.role])).toEqual([
      ['Food Stop', 'cafe'],
      ['Coffee Barn', 'cafe'],
      ['Hydrate', 'cafe'],
      ['Tap', 'water'],
      ['The Swan', 'aid'],
      ['Club House', 'aid'],
      ['Med Tent', 'aid'],
      ['Cafe', 'cafe'],
      ['Turn Left', 'waypoint'],
      ['Split', 'waypoint'],
      ['Poppys Tea Room', 'cafe'],
      ['Village Bakery', 'cafe'],
      ['Drinking Water Tap', 'water'],
      ['First Aid Post', 'aid'],
      ['Village Hall', 'waypoint'],
      ['Scaffold Yard', 'waypoint'],
      ['scaffold', 'waypoint'],
    ]);
  });

  it('extracts coordinates and waypoint roles from real public/gpx/*.gpx files', () => {
    const loadGpx = (file) =>
      extractGpxCoordinates(
        parseGpxText(readFileSync(resolve(process.cwd(), 'public/gpx', file), 'utf8'))
      );

    const fourCounties = loadGpx('COURSE_101066296-4Counties(110).gpx');
    expect(fourCounties.start).toBeTruthy();
    expect(fourCounties.end).toBeTruthy();
    expect(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']).toContain(fourCounties.direction);
    expect(fourCounties.waypoints).toHaveLength(6);
    expect(fourCounties.waypoints.filter((w) => w.role === 'cafe')).toHaveLength(5);
    expect(fourCounties.waypoints.filter((w) => w.role === 'aid')).toHaveLength(1);

    const roastery = loadGpx('COURSE_253592722_TheRoastery(45-C).gpx');
    expect(roastery.start.lat).toBeCloseTo(52.3063, 3);
    expect(roastery.start.lon).toBeCloseTo(-0.0004, 3);
    expect(roastery.waypoints.some((w) => w.name === 'The Roastery' && w.role === 'cafe')).toBe(
      true
    );
    expect(roastery.waypoints.some((w) => w.name === 'The Swan' && w.role === 'aid')).toBe(true);

    const winners = loadGpx('COURSE_117737900-WinnersFinchingfield(90).gpx');
    expect(winners.waypoints.some((w) => w.type === 'INFO' && w.role === 'waypoint')).toBe(true);
    expect(winners.waypoints.some((w) => w.type === 'FOOD' && w.role === 'cafe')).toBe(true);
    expect(winners.waypoints.some((w) => w.type === 'WATER' && w.role === 'water')).toBe(true);

    const denver = loadGpx('COURSE_148745980-DenverWindmill(73).gpx');
    expect(denver.waypoints.some((w) => w.type === 'SPORTS DRINK' && w.role === 'cafe')).toBe(true);

    const amor = loadGpx('COURSE_427095706_AmorCafe-Hardwick(32).gpx');
    expect(amor.waypoints).toEqual([]);
    expect(amor.start).toBeTruthy();
    expect(amor.end).toBeTruthy();

    const clare = loadGpx('COURSE_120075367-Clare(88).gpx');
    expect(
      clare.waypoints.some(
        (w) => w.name === 'Cafe Clare' && w.type === 'GENERIC' && w.role === 'cafe'
      )
    ).toBe(true);

    const holly = loadGpx('COURSE_436005024-HollyLodgeReverseLoopCatworth(60).gpx');
    expect(
      holly.waypoints.some(
        (w) => w.name === 'Holly Lodge Caf' && w.type === 'GENERIC' && w.role === 'cafe'
      )
    ).toBe(true);

    const stanwick = loadGpx('COURSE_44745561-StanwickLakes(68).gpx');
    expect(
      stanwick.waypoints.some((w) => w.name === 'Cafe' && w.type === 'GENERIC' && w.role === 'cafe')
    ).toBe(true);
  });
});

describe('parseCoordinateInput', () => {
  it('parses plain decimal coordinate pairs in comma, space, and signed formats', () => {
    expect(parseCoordinateInput('52.3063, -0.0004')).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(parseCoordinateInput('52.3063,-0.0004')).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(parseCoordinateInput('  52.3063 ,  -0.0004  ')).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(parseCoordinateInput('52.3063 -0.0004')).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(parseCoordinateInput('52.21746\t0.01047')).toEqual({ lat: 52.21746, lon: 0.01047 });
    expect(parseCoordinateInput('+52.3063, +0.0004')).toEqual({ lat: 52.3063, lon: 0.0004 });
    expect(parseCoordinateInput('-33.8688, 151.2093')).toEqual({ lat: -33.8688, lon: 151.2093 });
    expect(parseCoordinateInput('52, -1')).toEqual({ lat: 52, lon: -1 });
  });

  it('normalises -0 to 0 and accepts inclusive WGS84 boundary coordinates', () => {
    const zero = parseCoordinateInput('-0, -0.0');
    expect(zero).toEqual({ lat: 0, lon: 0 });
    expect(Object.is(zero.lat, 0)).toBe(true);
    expect(Object.is(zero.lon, 0)).toBe(true);

    expect(parseCoordinateInput('90, 180')).toEqual({ lat: 90, lon: 180 });
    expect(parseCoordinateInput('-90, -180')).toEqual({ lat: -90, lon: -180 });
    expect(parseCoordinateInput('90, -180')).toEqual({ lat: 90, lon: -180 });
    expect(parseCoordinateInput('-90, 180')).toEqual({ lat: -90, lon: 180 });
  });

  it('parses Google Maps URL formats with !3d/!4d pin precedence over @lat,lon', () => {
    expect(
      parseCoordinateInput('https://www.google.com/maps/place/Ely/@52.3981,0.2642,15z')
    ).toEqual({ lat: 52.3981, lon: 0.2642 });

    expect(
      parseCoordinateInput('https://www.google.com/maps/@52.3063,-0.0004,14z/data=!3m1!1e3')
    ).toEqual({ lat: 52.3063, lon: -0.0004 });

    expect(parseCoordinateInput('https://maps.google.com/?q=52.2174,0.0105')).toEqual({
      lat: 52.2174,
      lon: 0.0105,
    });

    expect(parseCoordinateInput('https://www.google.com/maps?q=52.2174,+0.0105&z=15')).toEqual({
      lat: 52.2174,
      lon: 0.0105,
    });

    expect(parseCoordinateInput('https://maps.google.com/?q=52.2174%2C0.0105')).toEqual({
      lat: 52.2174,
      lon: 0.0105,
    });

    expect(parseCoordinateInput('https://maps.google.com/?q=loc:52.36,-0.09')).toEqual({
      lat: 52.36,
      lon: -0.09,
    });

    expect(
      parseCoordinateInput('https://www.google.com/maps/search/?api=1&query=52.36,-0.09')
    ).toEqual({ lat: 52.36, lon: -0.09 });

    expect(parseCoordinateInput('https://maps.google.com/maps?ll=52.36,-0.09&z=12')).toEqual({
      lat: 52.36,
      lon: -0.09,
    });

    expect(
      parseCoordinateInput(
        'https://www.google.co.uk/maps/place/Test/@52.3900,0.2600,15z/data=!3m1!4b1!4m5!3m4!1s0x0:0x0!8m2!3d52.3981!4d0.2642'
      )
    ).toEqual({ lat: 52.3981, lon: 0.2642 });

    expect(
      parseCoordinateInput('https://www.google.com/maps/place/Ely/?q=Ely/@52.3981,0.2642,15z')
    ).toEqual({ lat: 52.3981, lon: 0.2642 });

    expect(parseCoordinateInput('https://maps.google.com/?q=52.3063,-0.0004(Label)')).toEqual({
      lat: 52.3063,
      lon: -0.0004,
    });

    expect(
      parseCoordinateInput('https://maps.google.com/?q=52.3063,-0.0004%20(Cafe%20Stop)')
    ).toEqual({ lat: 52.3063, lon: -0.0004 });

    expect(
      parseCoordinateInput('https://maps.google.com/?q=loc:52.3063,-0.0004%20(Start%20Point)')
    ).toEqual({ lat: 52.3063, lon: -0.0004 });

    for (const validHostUrl of [
      'https://maps.google.com/@52.3,-0.1,15z',
      'https://maps.google.co.uk/@52.3,-0.1,15z',
      'https://www.google.com.au/maps/@52.3,-0.1,15z',
      'https://www.google.de/maps/@52.3,-0.1,15z',
      'https://www.google.fr/maps/@52.3,-0.1,15z',
      'https://goo.gl/maps/?q=52.3,-0.1',
      'https://maps.app.goo.gl/?q=52.3,-0.1',
    ]) {
      expect(parseCoordinateInput(validHostUrl)).toEqual({ lat: 52.3, lon: -0.1 });
    }
  });

  it('parses OpenStreetMap mlat/mlon and #map=z/lat/lon URLs', () => {
    expect(
      parseCoordinateInput('https://www.openstreetmap.org/?mlat=52.3063&mlon=-0.0004')
    ).toEqual({ lat: 52.3063, lon: -0.0004 });

    expect(
      parseCoordinateInput(
        'https://www.openstreetmap.org/?mlat=52.3063&mlon=-0.0004#map=16/52.4000/0.1000'
      )
    ).toEqual({ lat: 52.3063, lon: -0.0004 });

    expect(parseCoordinateInput('https://www.openstreetmap.org/#map=15/52.3063/-0.0004')).toEqual({
      lat: 52.3063,
      lon: -0.0004,
    });

    expect(parseCoordinateInput('https://osm.org/#map=14/52.2/-0.1')).toEqual({
      lat: 52.2,
      lon: -0.1,
    });
  });

  it('rejects out-of-range, non-string, malformed, scientific notation, and non-map URLs', () => {
    const invalidInputs = [
      '',
      '   ',
      null,
      undefined,
      123,
      {},
      [],
      true,
      'hello',
      'Swavesey, UK',
      'NaN, 0',
      'Infinity, -Infinity',
      '1e5, 0',
      '52.3063',
      '52.3063,',
      '52.3063, abc',
      '52.3063, -0.0004, 15',
      '52.3063, -0.0004 abc',
      '@52.3063,-0.0004',
      '90.0001, 0',
      '-90.0001, 0',
      '0, 180.0001',
      '0, -180.0001',
      '95.0, -200.0',
      'https://maps.google.com/?q=91.5,0.1',
      'https://www.google.com/maps/place/Ely',
      'https://maps.google.com/?q=Ely+Cathedral',
      'https://maps.google.com/@bad,coords',
      'https://maps.google.com/@52.3063,-0.0004abc',
      'https://maps.google.com/?q=',
      'https://maps.google.com/maps?ll=52.3',
      'https://www.openstreetmap.org/?mlat=95&mlon=0',
      'https://www.openstreetmap.org/#map=15/52.3/181',
      'https://evil.example.com/@52.3063,-0.0004',
      'https://google.evil.com/@52.3,-0.1',
      'https://google.attacker.org/@52.3,-0.1',
      'https://maps.google.evil.com/@52.3,-0.1',
      'https://evilgoogle.com/@52.3,-0.1',
      'https://google.com.evil.example/@52.3,-0.1',
      'https://google.org/@52.3,-0.1',
      'https://google.cat/@52.3,-0.1',
      'https://openstreetmap.org.evil.com/#map=15/52.3/-0.1',
      'https://notgoo.gl/?q=52.3,-0.1',
      'javascript:alert(1)//@52.3,-0.1',
    ];

    for (const bad of invalidInputs) {
      expect(parseCoordinateInput(bad)).toBeNull();
    }
  });

  it('rejects pathological 50k-character and 8k-boundary ReDoS inputs rapidly without backtracking', () => {
    // Warm up URL parser and regexes before timing in jsdom
    parseCoordinateInput('https://maps.google.com/@52.3,-0.1,15z');

    const inputs = [
      `${'1'.repeat(50000)}!`,
      `1${' '.repeat(50000)}!`,
      `1,${' '.repeat(50000)}!`,
      `https://maps.google.com/@${'1'.repeat(50000)}!`,
      `https://maps.google.com/?q=1,${' '.repeat(50000)}!`,
      `https://maps.google.com/?q=1,${' '.repeat(5000)}!`,
      `https://maps.google.com/@${'1'.repeat(8000)}!`,
    ];

    for (const s of inputs) {
      const start = performance.now();
      expect(parseCoordinateInput(s)).toBeNull();
      const elapsedMs = performance.now() - start;
      expect(elapsedMs).toBeLessThan(500);
    }
  });
});

describe('attachMapPicker', () => {
  it('returns safe no-op controller when L or map is invalid', () => {
    const { L, map } = createMockLeaflet();
    for (const ctrl of [
      attachMapPicker(null, map),
      attachMapPicker(L, null),
      attachMapPicker({}, {}),
      attachMapPicker({ marker: 'not-a-fn' }, map),
    ]) {
      expect(() => {
        ctrl.setMode('start');
        ctrl.setMarker(52.3, -0.0004);
        ctrl.clearMarker();
        ctrl.destroy();
      }).not.toThrow();
    }
  });

  it('places initialPoint silently and ignores invalid initialPoint', () => {
    const onPick = vi.fn();
    const { L, map } = createMockLeaflet();

    attachMapPicker(L, map, {
      onPick,
      initialPoint: { lat: 52.30632009, lon: -0.00052588 },
    });
    expect(L.marker).toHaveBeenCalledTimes(1);
    expect(L.marker.mock.calls[0][1].draggable).toBe(true);
    expect(L._markers[0].getLatLng()).toEqual({ lat: 52.30632, lng: -0.000526 });
    expect(onPick).not.toHaveBeenCalled();

    const bad = createMockLeaflet();
    attachMapPicker(bad.L, bad.map, {
      onPick,
      initialPoint: { lat: 95, lon: 0 },
    });
    expect(bad.L.marker).not.toHaveBeenCalled();
  });

  it('handles click events across modes, reuses single marker, and suppresses clicks in idle mode', () => {
    const onPick = vi.fn();
    const { L, map } = createMockLeaflet();
    const picker = attachMapPicker(L, map, { onPick });

    map._emitClick(52.30632009, -0.00052588);
    expect(L.marker).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.30632, lon: -0.000526, mode: 'cafe' });

    picker.setMode('start');
    map._emitClick(52.31, -0.01, true);
    expect(L.marker).toHaveBeenCalledTimes(1);
    expect(L._markers[0].setLatLng).toHaveBeenCalledWith([52.31, -0.01]);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.31, lon: -0.01, mode: 'start' });

    picker.setMode('end');
    map._emitClick(52.32, 0.02);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.32, lon: 0.02, mode: 'end' });

    picker.setMode('waypoint');
    map._emitClick(52.33, 0.03);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.33, lon: 0.03, mode: 'waypoint' });

    const callsBeforeIdle = onPick.mock.calls.length;
    picker.setMode('idle');
    expect(L._markers[0]._isDraggingEnabled()).toBe(false);
    map._emitClick(52.34, 0.04);
    expect(onPick).toHaveBeenCalledTimes(callsBeforeIdle);
    expect(L._markers[0].getLatLng()).toEqual({ lat: 52.33, lng: 0.03 });

    // Invalid mode and out-of-range clicks are ignored
    picker.setMode('bogus');
    picker.setMode('cafe');
    expect(L._markers[0]._isDraggingEnabled()).toBe(true);
    map._emitClick(95, 0);
    expect(onPick).toHaveBeenCalledTimes(callsBeforeIdle);
  });

  it('handles marker dragend and ignores dragend in idle mode', () => {
    const onPick = vi.fn();
    const { L, map } = createMockLeaflet();
    const picker = attachMapPicker(L, map, { onPick });

    map._emitClick(52.3, -0.0004);
    const marker = L._markers[0];
    marker._emitDragEnd(52.3500004, 0.0200004);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.35, lon: 0.02, mode: 'cafe' });

    // Fallback when dragend event lacks target
    marker._emitDragEnd(52.36, 0.03, false);
    expect(onPick).toHaveBeenLastCalledWith({ lat: 52.36, lon: 0.03, mode: 'cafe' });

    const countBeforeIdle = onPick.mock.calls.length;
    picker.setMode('idle');
    marker._emitDragEnd(52.37, 0.04);
    expect(onPick).toHaveBeenCalledTimes(countBeforeIdle);
  });

  it('supports silent setMarker(lat, lon), clearMarker(), and idempotent destroy()', () => {
    const onPick = vi.fn();
    const { L, map } = createMockLeaflet();
    const picker = attachMapPicker(L, map, { onPick });

    picker.setMarker(52.2174, 0.0105);
    expect(L.marker).toHaveBeenCalledTimes(1);
    expect(L._markers[0].getLatLng()).toEqual({ lat: 52.2174, lng: 0.0105 });
    expect(onPick).not.toHaveBeenCalled();

    // Invalid setMarker calls are ignored without corrupting position
    picker.setMarker(NaN, 0);
    picker.setMarker(91, 0);
    picker.setMarker(0, -181);
    expect(L._markers[0].getLatLng()).toEqual({ lat: 52.2174, lng: 0.0105 });

    picker.clearMarker();
    expect(L._markers[0]._isRemoved()).toBe(true);
    expect(L._markers[0]._dragListenerCount()).toBe(0);
    expect(() => picker.clearMarker()).not.toThrow();

    // Subsequent click after clearMarker creates a new marker
    map._emitClick(52.31, 0.01);
    expect(L.marker).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenCalledTimes(1);

    picker.destroy();
    expect(map._clickListenerCount()).toBe(0);
    expect(L._markers[1]._isRemoved()).toBe(true);

    // Idempotent destroy and no-ops after destroy
    picker.destroy();
    picker.setMode('start');
    picker.setMarker(52.4, 0.2);
    picker.clearMarker();
    map._emitClick(52.5, 0.3);
    L._markers[1]._emitDragEnd(52.6, 0.4);
    expect(L.marker).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('works with minimal Leaflet stubs omitting L.divIcon and marker.dragging', () => {
    const onPick = vi.fn();
    const { L, map } = createMockLeaflet({ withDivIcon: false, withDragging: false });
    const picker = attachMapPicker(L, map, { onPick });

    map._emitClick(52.3, -0.0004);
    picker.setMode('start');
    picker.setMode('idle');
    picker.clearMarker();
    picker.destroy();

    expect(onPick).toHaveBeenCalledTimes(1);
  });
});

describe('COORDINATE_INSTRUCTIONS & renderCoordinateInstructionsHtml', () => {
  it('provides clear instructions covering Google Maps (desktop & mobile), Garmin, RideWithGPS, Komoot, and OSM', () => {
    expect(Array.isArray(COORDINATE_INSTRUCTIONS)).toBe(true);
    const platforms = COORDINATE_INSTRUCTIONS.map((item) => item.platform);
    expect(platforms.some((p) => /google maps.*desktop/i.test(p))).toBe(true);
    expect(platforms.some((p) => /google maps.*mobile/i.test(p))).toBe(true);
    expect(platforms.some((p) => /garmin connect/i.test(p))).toBe(true);
    expect(platforms.some((p) => /ridewithgps/i.test(p))).toBe(true);
    expect(platforms.some((p) => /komoot/i.test(p))).toBe(true);
    expect(platforms.some((p) => /openstreetmap/i.test(p))).toBe(true);

    for (const item of COORDINATE_INSTRUCTIONS) {
      expect(typeof item.id).toBe('string');
      expect(item.id.length).toBeGreaterThan(0);
      expect(Array.isArray(item.steps)).toBe(true);
      expect(item.steps.length).toBeGreaterThanOrEqual(2);
      expect(item.steps.every((s) => typeof s === 'string' && s.trim().length > 0)).toBe(true);
    }
  });

  it('renders semantic <details class="coord-guide"> markup with safe links and no raw script/undefined text', () => {
    const html = renderCoordinateInstructionsHtml();
    const container = document.createElement('div');
    container.innerHTML = html;

    const details = container.querySelector('details.coord-guide');
    expect(details).not.toBeNull();
    const summary = details.querySelector('summary');
    expect(summary.textContent).toMatch(/find.*coord/i);

    const cards = details.querySelectorAll('.coord-guide-card');
    expect(cards.length).toBe(COORDINATE_INSTRUCTIONS.length);

    const text = details.textContent;
    expect(text).toMatch(/Google Maps/i);
    expect(text).toMatch(/Garmin Connect/i);
    expect(text).toMatch(/RideWithGPS/i);
    expect(text).toMatch(/Komoot/i);
    expect(text).toMatch(/OpenStreetMap/i);
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('[object Object]');
    expect(text).not.toContain('NaN');

    const links = details.querySelectorAll('a');
    expect(links.length).toBeGreaterThanOrEqual(5);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('href')).toMatch(/^https:\/\//);
    }
  });

  it('escapes HTML payloads and blocks javascript: URLs in renderCoordinateInstructionsHtml', () => {
    const html = renderCoordinateInstructionsHtml([
      {
        id: 'evil" onclick="alert(1)',
        platform: '<script>alert(1)</script>Evil Map',
        url: 'javascript:alert(2)',
        summary: '<img src=x onerror=alert(3)>',
        steps: ['Step & <svg onload=alert(4)>'],
        tip: 'Tip "quoted"',
      },
    ]);

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
    expect(html).not.toContain('<svg ');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;Evil Map');
    expect(html).toContain('&lt;img src=x onerror=alert(3)&gt;');
    expect(html).toContain('Step &amp; &lt;svg onload=alert(4)&gt;');
    expect(html).toContain('data-platform="evil&quot; onclick=&quot;alert(1)"');

    expect(() => renderCoordinateInstructionsHtml(null)).not.toThrow();
  });
});
