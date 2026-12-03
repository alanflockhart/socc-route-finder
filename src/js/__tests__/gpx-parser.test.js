// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseGpxText, haversineMetres, calcBearing, bearingToCompass8 } from '../gpx-parser.js';

describe('geodesic helpers', () => {
  it('computes haversineMetres accurately and returns 0 for identical coordinates', () => {
    expect(haversineMetres(52.3063, -0.0004, 52.3063, -0.0004)).toBe(0);
    // ~1 degree of latitude is ~111.195 km
    const dist = haversineMetres(52.0, 0.0, 53.0, 0.0);
    expect(dist).toBeGreaterThan(110500);
    expect(dist).toBeLessThan(111800);
  });

  it('computes calcBearing and bearingToCompass8 cleanly', () => {
    expect(calcBearing(52.0, 0.0, 53.0, 0.0)).toBeCloseTo(0, 1);
    expect(calcBearing(52.0, 0.0, 52.0, 1.0)).toBeCloseTo(89.6, 0);
    expect(calcBearing(53.0, 0.0, 52.0, 0.0)).toBeCloseTo(180, 1);

    expect(bearingToCompass8(0)).toBe('N');
    expect(bearingToCompass8(45)).toBe('NE');
    expect(bearingToCompass8(90)).toBe('E');
    expect(bearingToCompass8(225)).toBe('SW');
    expect(bearingToCompass8(359)).toBe('N');
    expect(bearingToCompass8(-45)).toBe('NW');
  });
});

describe('parseGpxText', () => {
  it('throws Error on invalid XML, non-GPX root, or zero points', () => {
    expect(() => parseGpxText('')).toThrow();
    expect(() => parseGpxText('<gpx><trkpt lat="52.3"></gpx>')).toThrow();
    expect(() => parseGpxText('<kml><Placemark/></kml>')).toThrow();
    expect(() => parseGpxText('<gpx><trk><name>Empty</name></trk></gpx>')).toThrow();
  });

  it('parses <trkpt> with 2m elevation noise threshold, bounds, cumDistM/cumDistMi, and directionFromHQ', () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1">
        <metadata><name>Meta Name</name></metadata>
        <trk>
          <name>North Loop</name>
          <trkseg>
            <trkpt lat="52.3063" lon="-0.0004"><ele>10.0</ele><time>2026-01-01T09:00:00Z</time></trkpt>
            <trkpt lat="52.3163" lon="-0.0004"><ele>11.5</ele></trkpt>
            <trkpt lat="52.3263" lon="-0.0004"><ele>10.5</ele></trkpt>
            <trkpt lat="52.3363" lon="-0.0004"><ele>15.5</ele></trkpt>
          </trkseg>
        </trk>
      </gpx>`;
    const parsed = parseGpxText(gpx);
    expect(parsed.name).toBe('North Loop');
    expect(parsed.points).toHaveLength(4);
    expect(parsed.points[0].cumDistM).toBe(0);
    expect(parsed.points[3].cumDistM).toBeCloseTo(parsed.totalDistM, 5);
    expect(parsed.points[3].cumDistMi).toBeCloseTo(parsed.totalDistM / 1609.344, 5);
    expect(parsed.start).toEqual({ lat: 52.3063, lon: -0.0004 });
    expect(parsed.end).toEqual({ lat: 52.3363, lon: -0.0004 });
    // +1.5 (<2m noise ignored), -1.0 (<2m noise ignored), +5.0 (>2m committed)
    expect(parsed.totalAscentM).toBeCloseTo(5.0, 5);
    expect(parsed.totalDescentM).toBe(0);
    expect(parsed.bounds).toEqual({
      minLat: 52.3063,
      maxLat: 52.3363,
      minLon: -0.0004,
      maxLon: -0.0004,
    });
    expect(parsed.directionFromHQ).toBe('N');
  });

  it('supports <rtept> fallback and <wpt> extraction, and rejects 1-point GPX tracks', () => {
    const rteGpx = `<?xml version="1.0" encoding="UTF-8"?>
      <gpx version="1.1">
        <wpt lat="52.25" lon="0.10"><ele>15</ele><name>Cafe Stop</name><type>FOOD</type><desc>Tea &amp; cake</desc></wpt>
        <rte>
          <name>Route Fallback</name>
          <rtept lat="52.3063" lon="-0.0004"><ele>12</ele></rtept>
          <rtept lat="52.3063" lon="0.1000"><ele>20</ele></rtept>
        </rte>
      </gpx>`;
    const parsed = parseGpxText(rteGpx);
    expect(parsed.name).toBe('Route Fallback');
    expect(parsed.points).toHaveLength(2);
    expect(parsed.waypoints).toEqual([
      { name: 'Cafe Stop', lat: 52.25, lon: 0.1, type: 'FOOD', desc: 'Tea & cake' },
    ]);
    expect(parsed.totalAscentM).toBeCloseTo(8, 5);
    expect(parsed.directionFromHQ).toBe('E');

    const oneTrkptGpx = `<gpx version="1.1"><trk><trkseg><trkpt lat="52.3063" lon="-0.0004"/></trkseg></trk></gpx>`;
    expect(() => parseGpxText(oneTrkptGpx)).toThrow(/at least 2/i);

    const oneRteptGpx = `<gpx version="1.1"><rte><rtept lat="52.3063" lon="-0.0004"/></rte></gpx>`;
    expect(() => parseGpxText(oneRteptGpx)).toThrow(/at least 2/i);

    const oneValidOfTwoGpx = `<gpx version="1.1"><trk><trkseg><trkpt lat="52.3063" lon="-0.0004"/><trkpt lat="bad" lon="bad"/></trkseg></trk></gpx>`;
    expect(() => parseGpxText(oneValidOfTwoGpx)).toThrow(/at least 2/i);
  });

  it('parses real repository GPX files in public/gpx/', () => {
    const fourCountiesPath = resolve(
      process.cwd(),
      'public/gpx/COURSE_101066296-4Counties(110).gpx'
    );
    const fourCounties = parseGpxText(readFileSync(fourCountiesPath, 'utf8'));
    expect(fourCounties.waypoints).toHaveLength(6);
    expect(fourCounties.totalDistMi).toBeGreaterThan(105);
    expect(fourCounties.totalDistMi).toBeLessThan(115);
    for (let i = 1; i < fourCounties.points.length; i++) {
      expect(fourCounties.points[i].cumDistM).toBeGreaterThanOrEqual(
        fourCounties.points[i - 1].cumDistM
      );
    }

    const amorPath = resolve(
      process.cwd(),
      'public/gpx/COURSE_427095706_AmorCafe-Hardwick(32).gpx'
    );
    const amor = parseGpxText(readFileSync(amorPath, 'utf8'));
    expect(amor.waypoints).toEqual([]);
    expect(amor.totalDistMi).toBeGreaterThan(30);
    expect(amor.totalDistMi).toBeLessThan(35);
  });
});
