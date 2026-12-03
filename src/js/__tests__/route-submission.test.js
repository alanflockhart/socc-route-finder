// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  extractGarminCourseId,
  buildCanonicalGpxFilename,
  buildCanonicalGpxUrl,
  validateRouteSubmission,
  buildSubmissionPayload,
} from '../route-submission.js';
import { submitRoutePR } from '../pr-service.js';
import { normaliseGpxUrl } from '../utils.js';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Test">
  <metadata><name>Johnson's Old Hurst</name></metadata>
  <trk><name>Johnson's Old Hurst</name><trkseg>
    <trkpt lat="52.3063" lon="-0.0005"><ele>12</ele></trkpt>
    <trkpt lat="52.3400" lon="-0.0400"><ele>25</ele></trkpt>
    <trkpt lat="52.3062" lon="-0.0010"><ele>14</ele></trkpt>
  </trkseg></trk>
</gpx>`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('route-submission', () => {
  it('extracts Garmin course IDs from URLs and raw IDs', () => {
    expect(extractGarminCourseId('https://connect.garmin.com/modern/course/417699358')).toBe('417699358');
    expect(extractGarminCourseId('417699358')).toBe('417699358');
    expect(extractGarminCourseId('https://example.com/other')).toBe('');
  });

  it('builds canonical GPX filenames and avoids collisions', () => {
    const f1 = buildCanonicalGpxFilename(
      "Johnson's Old Hurst",
      27.07,
      'https://connect.garmin.com/modern/course/417699358'
    );
    expect(f1).toBe('COURSE_417699358_JohnsonsOldHurst(27).gpx');

    const f2 = buildCanonicalGpxFilename(
      'St. Ives & Over <script>alert(1)</script> — 2026!!',
      45.2,
      ''
    );
    expect(f2).toMatch(/^[A-Za-z0-9_()-]+\.gpx$/);
    expect(f2).not.toContain('<script>');

    const f3 = buildCanonicalGpxFilename('Test Loop', 30, '', ['SOCC_TestLoop(30).gpx']);
    expect(f3).toBe('SOCC_TestLoop(30)-2.gpx');
  });

  it('builds canonical gpx_url compatible with normaliseGpxUrl()', () => {
    const url = buildCanonicalGpxUrl('COURSE_417699358_JohnsonsOldHurst(27).gpx');
    expect(url).toBe(
      'https://alanflockhart.github.io/socc-route-finder/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx'
    );
    expect(normaliseGpxUrl(url, '/socc-route-finder/')).toBe(url);
  });

  it('validates route submissions and rejects invalid GPX or coords', () => {
    const bad = validateRouteSubmission({ route_name: '', direction: 'INVALID', distance_miles: -5 }, '');
    expect(bad.valid).toBe(false);
    expect(bad.errors.gpx).toBeTruthy();
    expect(bad.errors.route_name).toBeTruthy();
    expect(bad.errors.direction).toBeTruthy();
    expect(bad.errors.distance_miles).toBeTruthy();

    const ok = validateRouteSubmission(
      {
        route_name: 'Old Hurst Loop',
        type: 'Road',
        direction: 'NW',
        distance_miles: 27,
        ascent_metres: 120,
        start_lat: 52.3063,
        start_lon: -0.0005,
        cafes: [{ name: 'The Roastery', lat: 52.35, lon: -0.08 }],
      },
      SAMPLE_GPX
    );
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual({});
  });

  it('builds complete PR payload with public/gpx/ and submissions/ paths', () => {
    const payload = buildSubmissionPayload(
      {
        route_name: "Johnson's Old Hurst",
        type: 'Road',
        direction: 'NW',
        distance_miles: 27.1,
        ascent_metres: 119,
        start_lat: 52.3063,
        start_lon: -0.0005,
        end_lat: 52.3062,
        end_lon: -0.001,
        cafes: [{ name: 'Johnsons Farm', lat: 52.35, lon: -0.08 }],
      },
      null,
      SAMPLE_GPX
    );
    expect(payload.gpxPath).toMatch(/^public\/gpx\/.*\.gpx$/);
    expect(payload.submissionPath).toBe('submissions/johnson-s-old-hurst.json');
    expect(payload.sheetRow['Route Name']).toBe("Johnson's Old Hurst");
    expect(payload.prTitle).toContain("Johnson's Old Hurst");
  });
});

describe('pr-service', () => {
  it('supports dry-run mode without network calls', async () => {
    const payload = buildSubmissionPayload(
      {
        route_name: 'Dry Run Loop',
        type: 'Road',
        direction: 'N',
        distance_miles: 20,
        ascent_metres: 100,
        start_lat: 52.3063,
        start_lon: -0.0005,
      },
      null,
      SAMPLE_GPX
    );
    const res = await submitRoutePR(payload, { mode: 'dry-run' });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe('dry-run');
    expect(res.files).toEqual([payload.gpxPath, payload.submissionPath]);
  });

  it('posts payload to local-dev middleware', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        mode: 'local-dev',
        prUrl: 'https://github.com/alanflockhart/socc-route-finder/pull/999',
        branch: 'route/test',
        files: ['public/gpx/SOCC_Test(20).gpx', 'submissions/test.json'],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const payload = buildSubmissionPayload(
      {
        route_name: 'Test',
        type: 'Road',
        direction: 'N',
        distance_miles: 20,
        ascent_metres: 50,
        start_lat: 52.3,
        start_lon: 0.0,
      },
      null,
      SAMPLE_GPX
    );
    const res = await submitRoutePR(payload, { mode: 'local-dev' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.prUrl).toContain('/pull/999');
  });
});
