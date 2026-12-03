import { test, expect } from '@playwright/test';
import {
  installNetworkStubs,
  attachErrorCollectors,
  appUrl,
  gpxFixturePath,
} from './helpers/network-stubs.js';

async function uploadFixtureGpx(page, filename) {
  await page.locator('#fileInput').setInputFiles(gpxFixturePath(filename));
  await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });
}

/* ════════════════════════════════════════════════════════════════════
   RF4 — Route Analyser Core & Fixes
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF4 — Route Analyser Core & Boundaries', () => {
  test('T1-RF4-01 @tier1 @m1 Local GPX file upload via input/dropzone', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.locator('#statDist')).toContainText('27.0 mi');
    await expect(page.locator('#statTime')).not.toHaveText('—');
    await expect(page.locator('#statAscent')).toContainText('m');
    await expect(page.locator('#statDescent')).toContainText('m');
    await expect(page.locator('#statMaxElev')).toContainText('m');
    await expect(page.locator('#statMinElev')).toContainText('m');

    const mapBox = await page.locator('#analyserMap').boundingBox();
    expect(mapBox.width).toBeGreaterThan(100);
    expect(mapBox.height).toBeGreaterThan(100);
    await expect(page.locator('#elevChart')).toBeVisible();
    errors.assertClean();
  });

  test('T1-RF4-02 @tier1 @m1 ?gpx= URL loading (relative & same-origin) & Share link', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (txt) => {
            window.__copiedAnalyserShare = txt;
          },
        },
      });
    });
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html?gpx=gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx'));
    await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#routeTitle')).toContainText("Johnson's Old Hurst (27)");

    const shareBtn = page.locator('#shareBtn');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();
    const copied = await page.evaluate(() => window.__copiedAnalyserShare);
    expect(copied).toContain('route-analyser.html?gpx=');
    errors.assertClean();
  });

  test('T1-RF4-03 @tier1 @m1 Route title with & and apostrophe renders un-double-escaped', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'amp-title.gpx');

    const title = await page.locator('#routeTitle').textContent();
    expect(title.trim()).toBe("Johnson's & Friends (45)");
    expect(title).not.toContain('&amp;');
    expect(title).not.toContain('&#39;');
    errors.assertClean();
  });

  test('T1-RF4-04 @tier1 @m1 Speed slider dynamically recalculates ride time', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    const slider = page.locator('#speedSlider');
    await slider.fill('10');
    await slider.dispatchEvent('input');
    await expect(page.locator('#speedVal')).toHaveText('10.0 mph');
    const slowTime = await page.locator('#statTime').textContent();

    await slider.fill('20');
    await slider.dispatchEvent('input');
    await expect(page.locator('#speedVal')).toHaveText('20.0 mph');
    const fastTime = await page.locator('#statTime').textContent();

    expect(fastTime).not.toBe(slowTime);
    expect(fastTime).toMatch(/1h 2[01]m/);
    errors.assertClean();
  });

  test('T1-RF4-05 @tier1 @m1 Weather forecast date picker & Wind Analysis segments', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.locator('#weatherContent .hour-card').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#windContent')).toContainText(/tailwind|headwind|crosswind/i);

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await page.locator('#weatherDate').fill(tomorrow);
    await page.locator('#weatherDate').dispatchEvent('change');

    await expect(page.locator('#weatherContent .hour-card').first()).toBeVisible();
    await expect(page.locator('#windContent')).toContainText(/first half|second half|tailwind|headwind|crosswind/i);
    errors.assertClean();
  });

  test('T1-RF4-06 @tier1 @m1 TomTom closures (incl. MultiLineString), SOCC Cafes & Overpass stop window', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.locator('#closuresToggle')).toContainText(/\([1-9]\d*\)/, { timeout: 10000 });
    await expect(page.locator('#soccCafesToggle')).toContainText(/\([1-9]\d*\)/, { timeout: 10000 });
    await expect(page.locator('#osmCafesToggle')).toContainText(/\([1-9]\d*\)/, { timeout: 10000 });

    const closuresBtn = page.locator('#closuresToggle');
    await closuresBtn.click();
    await expect(closuresBtn).not.toHaveClass(/active/);
    await closuresBtn.click();
    await expect(closuresBtn).toHaveClass(/active/);

    const queriesBefore = stubs.getOverpassQueries().length;
    await page.locator('#cafeWindowStart').fill('10');
    await page.locator('#cafeWindowStart').dispatchEvent('input');
    await page.locator('#cafeWindowEnd').fill('25');
    await page.locator('#cafeWindowEnd').dispatchEvent('input');

    await expect.poll(() => stubs.getOverpassQueries().length, { timeout: 5000 }).toBeGreaterThan(queriesBefore);
    await expect(page.locator('#cafeWindowLabel')).toContainText(/10\.0\s*–\s*25\.0\s*mi/);
    errors.assertClean();
  });

  test('T2-RF4-01 @tier2 @m1 Malformed XML, zero-byte & non-GPX file rejection', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));

    await page.locator('#fileInput').setInputFiles(gpxFixturePath('sample.pdf'));
    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#errorMsg')).toContainText(/\.gpx|\.xml/i);
    await expect(page.locator('#analysisSection')).not.toBeVisible();

    await page.locator('#fileInput').setInputFiles(gpxFixturePath('malformed.gpx'));
    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#analysisSection')).not.toBeVisible();

    await page.locator('#fileInput').setInputFiles(gpxFixturePath('zero-byte.gpx'));
    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#analysisSection')).not.toBeVisible();

    expect(errors.pageErrors).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
  });

  test('T2-RF4-02 @tier2 @m1 Empty track & single-point (< 2 trkpt) GPX rejection', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));

    await page.locator('#fileInput').setInputFiles(gpxFixturePath('empty-track.gpx'));
    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#errorMsg')).toContainText(/no track|no.*points|at least 2/i);

    await page.locator('#fileInput').setInputFiles(gpxFixturePath('single-point.gpx'));
    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#errorMsg')).toContainText(/at least 2|valid points|no track/i);
    expect(errors.pageErrors).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
  });

  test('T2-RF4-03 @tier2 @m1 < 2 mi short route stop-window slider edge case', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'short-1.2mi.gpx');

    await expect
      .poll(async () => Number(await page.locator('#cafeWindowEnd').getAttribute('max')))
      .toBeLessThanOrEqual(2);
    const maxAttr = await page.locator('#cafeWindowEnd').getAttribute('max');
    const maxMiles = Number(maxAttr);
    expect(maxMiles).toBeGreaterThan(0);
    expect(maxMiles).toBeLessThanOrEqual(2);

    await page.locator('#cafeWindowStart').fill('0');
    await page.locator('#cafeWindowStart').dispatchEvent('input');
    await page.locator('#cafeWindowEnd').fill(String(maxAttr));
    await page.locator('#cafeWindowEnd').dispatchEvent('input');

    await page.locator('#cafeWindowStart').fill('0.5');
    await page.locator('#cafeWindowStart').dispatchEvent('input');

    const label = (await page.locator('#cafeWindowLabel').textContent()) || '';
    expect(label).not.toMatch(/-\d/);
    expect(label).not.toContain('NaN');
    errors.assertClean();
  });

  test('T2-RF4-04 @tier2 @m1 GPX with zero elevation / no <ele> tags & zero ascent', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'no-ele.gpx');

    await expect(page.locator('#statAscent')).toContainText(/n\/a|0\s*m|—/i);
    await expect(page.locator('#elevationWrap')).toContainText(/no elevation data/i);

    await page.locator('#resetBtn').click();
    await uploadFixtureGpx(page, 'flat-zero-ascent.gpx');
    await expect(page.locator('#statAscent')).toContainText('0 m');
    await expect(page.locator('#statDescent')).toContainText('0 m');
    errors.assertClean();
  });

  test('T2-RF4-05 @tier2 @m1 Invalid ?gpx= URL scheme (javascript: / 404)', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html?gpx=javascript:alert(1)'));
    expect(errors.dialogs).toHaveLength(0);
    await expect(page.locator('#analysisSection')).not.toBeVisible();

    await page.goto(appUrl('route-analyser.html?gpx=https://example.com/missing.gpx'));
    await expect(page.locator('#errorMsg')).toBeVisible({ timeout: 10000 });
    expect(errors.pageErrors).toHaveLength(0);
  });

  test('T2-RF4-06 @tier2 @m1 Overpass API rate-limit (429) & TomTom failure graceful degradation', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page, { overpassStatus: 429, tomtomStatus: 500 });

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.locator('#statDist')).toContainText('27.0 mi');
    await expect(page.locator('#elevChart')).toBeVisible();
    await expect(page.locator('#weatherContent .hour-card').first()).toBeVisible({ timeout: 10000 });
    expect(errors.pageErrors).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
  });

  test('T2-RF4-07 @tier2 @m1 Out-of-range coordinates (lat=95, lon=200) GPX rejection', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await page.locator('#fileInput').setInputFiles(gpxFixturePath('invalid-coords.gpx'));

    await expect(page.locator('#errorMsg')).toBeVisible();
    await expect(page.locator('#analysisSection')).not.toBeVisible();
    expect(errors.pageErrors).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
  });

  test('T2-RF4-08 @tier2 @m1 GPX using <rte><rtept> instead of <trk><trkpt>', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'rtept-only.gpx');

    await expect(page.locator('#routeTitle')).toHaveText('Route Points Only (5)');
    await expect(page.locator('#statDist')).toContainText('5.0 mi');
    await expect(page.locator('#statAscent')).toContainText('10 m');
    await expect(page.locator('#elevChart')).toBeVisible();
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF5 — Security (Route Analyser XSS)
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF5 — Security (Route Analyser)', () => {
  test('T2-RF5-01 @tier2 @m1 XSS in GPX <name> and <wpt><name> on Route Analyser', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'xss-title.gpx');

    await expect(page.locator('#routeTitle')).toContainText('<script>window.__gpxXss=1</script>');
    const xss = await page.evaluate(() => ({
      titleXss: window.__gpxXss,
      wptXss: window.__gpxWptXss,
    }));
    expect(xss.titleXss).toBeUndefined();
    expect(xss.wptXss).toBeUndefined();
    errors.assertClean();
  });

  test('T2-RF5-02 @tier2 @m1 XSS in Overpass & TomTom incident descriptions', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page, {
      tomtomResponse: {
        incidents: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [-0.0005, 52.3063],
                [-0.001, 52.3075],
              ],
            },
            properties: {
              iconCategory: 7,
              from: '<img src=x onerror="window.__tomXss=1">Swavesey',
              to: 'Fen Drayton',
              events: [{ description: '<img src=x onerror="window.__tomXss=2">Closure' }],
            },
          },
        ],
      },
      overpassResponse: {
        elements: [
          {
            type: 'node',
            id: 9991,
            lat: 52.3782,
            lon: -0.0907,
            tags: {
              name: '<img src=x onerror="window.__osmXss=1">Safe Stop',
              amenity: 'cafe',
              website: 'javascript:alert(1)',
            },
          },
        ],
      },
    });

    await page.goto(appUrl('route-analyser.html'));
    await uploadFixtureGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.locator('#closuresToggle')).toContainText('(1)', { timeout: 10000 });
    await expect(page.locator('#osmCafesToggle')).toContainText('(1)', { timeout: 10000 });

    const badWebsiteCount = await page
      .locator('#analyserMap a[href^="javascript:"]')
      .count();
    expect(badWebsiteCount).toBe(0);

    const xss = await page.evaluate(() => ({
      tom: window.__tomXss,
      osm: window.__osmXss,
    }));
    expect(xss.tom).toBeUndefined();
    expect(xss.osm).toBeUndefined();
    errors.assertClean();
  });
});
