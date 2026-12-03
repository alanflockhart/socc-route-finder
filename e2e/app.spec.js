import { test, expect } from '@playwright/test';
import { installNetworkStubs, attachErrorCollectors, appUrl } from './helpers/network-stubs.js';

const CSV_HEADER =
  'Region,Type,Ridable,Route Name,Distance miles,Ascent (per Garmin),Garmin Connect Link,Last Ride,Busway Segment,Speed,Time,Time inc 30 minute coffee stop,Direction,Notes,Source,Start_lat,Start_long,gpx_url,cafe_name,cafe_hours,cafe_maps_url';

async function waitForRouteCards(page) {
  await expect(page.locator('article.route-card').first()).toBeVisible({ timeout: 15000 });
}

function routeCard(page, name) {
  return page
    .locator('article.route-card')
    .filter({ has: page.locator('.route-name', { hasText: name }) });
}

/* ════════════════════════════════════════════════════════════════════
   RF1 — Route Finder Loading, Cards, normaliseGpxUrl() & Views
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF1 — Route Finder Loading, Cards & Views', () => {
  test('T1-RF1-01 @tier1 @m1 Initial CSV load & hero stats', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await expect(page.locator('#hero-total')).toHaveText('6');
    await expect(page.locator('#hero-road')).toHaveText('3');
    await expect(page.locator('#hero-mtb')).toHaveText('2');
    await expect(page.locator('#hero-gravel')).toHaveText('1');
    await expect(page.locator('article.route-card')).toHaveCount(6);
    await expect(page.locator('#resultCount')).toContainText('6 of 6');
    errors.assertClean();
  });

  test('T1-RF1-02 @tier1 @m1 Card metadata, badges & cafe link', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = routeCard(page, "Johnson's Old Hurst (27)");
    await expect(card).toContainText('27.02 mi');
    await expect(card).toContainText('126 m');
    await expect(card).toContainText('Road');
    await expect(card).toContainText('NW');
    await expect(card).toContainText('15.5 mph');
    await expect(card).toContainText('2 h 15 min');

    const cafeLink = card.getByRole('link', { name: /Johnson's Coffee Shop/i });
    await expect(cafeLink).toHaveAttribute('target', '_blank');
    await expect(cafeLink).toHaveAttribute('rel', /noopener/);
    await expect(cafeLink).toHaveAttribute('rel', /noreferrer/);

    const garminLink = card.getByRole('link', { name: /Garmin Connect/i });
    await expect(garminLink).toHaveAttribute('target', '_blank');
    await expect(garminLink).toHaveAttribute('rel', /noopener/);
    errors.assertClean();
  });

  test('T1-RF1-03 @tier1 @m1 normaliseGpxUrl() variants resolve cleanly', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const customCsv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Route Public Path,20,100,,10 Jan,NO,15,1.3,2 h,N,,Club,52.3063,-0.0004,public/gpx/a.gpx,,,',
      'Cambridge Core,Road,YES,Route Slash Path,22,110,,11 Jan,NO,15,1.4,2 h,NE,,Club,52.3063,-0.0004,/gpx/b.gpx,,,',
      'Cambridge Core,Road,YES,Route Netlify Path,24,120,,12 Jan,NO,15,1.5,2 h,E,,Club,52.3063,-0.0004,https://socc-route-finder.netlify.app/gpx/c.gpx,,,',
      'Cambridge Core,Road,YES,Route Drive Path,26,130,,13 Jan,NO,15,1.6,2 h,SE,,Club,52.3063,-0.0004,https://drive.google.com/file/d/ABC123XYZ/view?usp=sharing,,,',
      'Cambridge Core,Road,YES,Route Dropbox Path,28,140,,14 Jan,NO,15,1.7,2 h,S,,Club,52.3063,-0.0004,https://www.dropbox.com/s/xyz987/d.gpx?dl=0,,,',
      'Cambridge Core,Road,YES,Route GitHub Blob,30,150,,15 Jan,NO,15,1.8,2 h,SW,,Club,52.3063,-0.0004,https://github.com/alanflockhart/socc-route-finder/blob/main/public/gpx/e.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: customCsv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const hrefOf = async (name) =>
      routeCard(page, name)
        .getByRole('link', { name: /download gpx/i })
        .getAttribute('href');

    expect(await hrefOf('Route Public Path')).toContain('/socc-route-finder/gpx/a.gpx');
    expect(await hrefOf('Route Slash Path')).toContain('/socc-route-finder/gpx/b.gpx');
    expect(await hrefOf('Route Netlify Path')).toContain('/socc-route-finder/gpx/c.gpx');
    expect(await hrefOf('Route Drive Path')).toBe('https://drive.google.com/uc?export=download&id=ABC123XYZ');
    expect(await hrefOf('Route Dropbox Path')).toBe('https://dl.dropboxusercontent.com/s/xyz987/d.gpx');
    expect(await hrefOf('Route GitHub Blob')).toBe(
      'https://raw.githubusercontent.com/alanflockhart/socc-route-finder/main/public/gpx/e.gpx'
    );
    errors.assertClean();
  });

  test('T1-RF1-04 @tier1 @m1 Expand card map, GPX track & elevation chart', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = routeCard(page, "Johnson's Old Hurst (27)");
    await card.getByRole('button', { name: /view on map/i }).click();

    await expect(card.getByRole('button', { name: /hide map/i })).toBeVisible();
    const mapPanel = card.locator('.map-panel');
    await expect(mapPanel).toHaveClass(/open/);

    const leafletBox = await card.locator('.leaflet-container').boundingBox();
    expect(leafletBox).not.toBeNull();
    expect(leafletBox.width).toBeGreaterThan(100);
    expect(leafletBox.height).toBeGreaterThan(100);

    const canvasBox = await card.locator('canvas').boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox.width).toBeGreaterThan(100);
    expect(canvasBox.height).toBeGreaterThan(40);
    errors.assertClean();
  });

  test('T1-RF1-05 @tier1 @m1 List <-> Master Map view switching', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.getByRole('tab', { name: /map/i }).click();
    const masterPanel = page.locator('#masterMapPanel');
    await expect(masterPanel).toBeVisible();
    await expect(masterPanel.locator('.leaflet-container')).toBeVisible();
    await expect(masterPanel.locator('.leaflet-interactive').first()).toBeVisible();

    await page.getByRole('tab', { name: /list/i }).click();
    await expect(page.locator('#listPanel')).toBeVisible();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    errors.assertClean();
  });

  test('T1-RF1-06 @tier1 @m1 Share button & hash deep-link scroll', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (txt) => {
            window.__copiedShareText = txt;
          },
        },
      });
    });
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = routeCard(page, 'The Roastery (45)');
    const shareBtn = card.locator('.btn-share');
    await shareBtn.click();

    await expect(page).toHaveURL(/#the-roastery-45$/);
    await expect(shareBtn).toContainText(/copied/i);
    const copied = await page.evaluate(() => window.__copiedShareText);
    expect(copied).toContain('#the-roastery-45');

    await page.goto(appUrl('#johnsons-farm-43'));
    const targetCard = page.locator('#route-johnsons-farm-43');
    await expect(targetCard).toBeVisible();
    await expect(targetCard).toBeInViewport();
    errors.assertClean();
  });

  test('T2-RF1-01 @tier2 @m1 Empty Routes CSV (headers only)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page, { routesCsv: `${CSV_HEADER}\n` });

    await page.goto(appUrl());
    await expect(page.locator('#hero-total')).toHaveText('0');
    await expect(page.locator('#resultCount')).toContainText('0 of 0');
    await expect(page.locator('.empty-state')).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF1-02 @tier2 @m1 Unrideable routes (Ridable=no, FALSE, ?Check cafe)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Rideable Yes Route,25,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,,Rideable Blank Route,26,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,NO,Blocked No Route,27,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,FALSE,Blocked False Route,28,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,?Check cafe,Blocked Cafe Check Route,29,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await expect(page.locator('article.route-card')).toHaveCount(2);
    const routeNames = page.locator('article.route-card .route-name');
    await expect(routeNames.filter({ hasText: 'Rideable Yes Route' })).toHaveCount(1);
    await expect(routeNames.filter({ hasText: 'Rideable Blank Route' })).toHaveCount(1);
    await expect(routeNames.filter({ hasText: 'Blocked No Route' })).toHaveCount(0);
    await expect(routeNames.filter({ hasText: 'Blocked False Route' })).toHaveCount(0);
    await expect(routeNames.filter({ hasText: 'Blocked Cafe Check Route' })).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF1-03 @tier2 @m1 Corrupted localStorage cache & network failure fallback', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await page.addInitScript(() => {
      localStorage.setItem('socc_routes_cache', '{corrupt json!!!');
    });
    await installNetworkStubs(page, { resetStorage: false, abortRoutes: true });

    await page.goto(appUrl());
    await expect(page.locator('.empty-state h3')).toContainText(/couldn't load routes/i);
    expect(errors.pageErrors).toHaveLength(0);
  });

  test('T2-RF1-04 @tier2 @m1 Route missing gpx_url, garmin_link, cafe_name, ascent_metres', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Minimal Club Loop,21.5,,,,,,,,S,,Club,,,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = routeCard(page, 'Minimal Club Loop');
    await expect(card).toContainText('0 m');
    await expect(card).toContainText('—');
    await expect(card.locator('.btn-garmin')).toHaveCount(0);
    await expect(card.locator('.cafe-row')).toHaveCount(0);

    const gpxBtn = card.locator('.btn-gpx');
    await expect(gpxBtn).toHaveAttribute('aria-disabled', 'true');
    errors.assertClean();
  });

  test('T2-RF1-05 @tier2 @m1 RFC4180 CSV with quoted commas, escaped quotes, and CRLF', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv =
      `${CSV_HEADER}\r\n` +
      'Cambridge Core,Road,YES,"St Ives, Loop ""North""",25.5,120,https://connect.garmin.com,10 Jan,NO,15,1.7,2 h 00 min,NW,"Careful, gravel section",Club,52.3063,-0.0004,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,Cafe,,\r\n';

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = page.locator('article.route-card').first();
    await expect(card.locator('.route-name')).toHaveText('St Ives, Loop "North"');
    await expect(card).toContainText('25.5 mi');
    await expect(card).toContainText('Careful, gravel section');
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF2 — Filtering & Chronological Sorting
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF2 — Filtering & Sorting', () => {
  test('T1-RF2-01 @tier1 @m1 Region dropdown deduplicated & switches region', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Cambs Classic,30,120,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,,,,',
      'Mallorca,Road,YES,Sa Calobra Loop,62,1800,,12 Feb,NO,14,4.5,5 h 00 min,NW,,Club,39.827,2.799,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const regionSelect = page.locator('#regionSelect');
    await expect(regionSelect.locator('option[value="Cambridge Core"]')).toHaveCount(1);
    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Cambs Classic');

    await regionSelect.selectOption('Mallorca');
    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Sa Calobra Loop');

    await regionSelect.selectOption('all');
    await expect(page.locator('article.route-card')).toHaveCount(2);
    errors.assertClean();
  });

  test('T1-RF2-02 @tier1 @m1 Route Type filter (Road / MTB / Gravel) & MTB badge', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const typeGroup = page.locator('#typeToggle');
    await typeGroup.getByRole('button', { name: /mtb/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(2);
    await expect(page.locator('#activeFilterCount')).toHaveText('1');
    await expect(page.locator('article.route-card .badge-type-mtb').first()).toBeVisible();

    await typeGroup.getByRole('button', { name: /gravel/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Rampton Histon Gravel');

    await typeGroup.getByRole('button', { name: /^all$/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    errors.assertClean();
  });

  test('T1-RF2-03 @tier1 @m1 Distance & Ascent range sliders + stepper buttons', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('[data-range-id="distMin"][data-range-step="1"]').click();
    await expect(page.locator('#distMinVal')).toHaveText('1 mi');

    await page.locator('#distMax').fill('30');
    await page.locator('#distMax').dispatchEvent('input');
    await expect(page.locator('#distMaxVal')).toHaveText('30 mi');

    await page.locator('#ascentMax').fill('200');
    await page.locator('#ascentMax').dispatchEvent('input');
    await expect(page.locator('#ascentMaxVal')).toHaveText('200 m');

    // Only <= 30 mi and <= 200 m ascent remain (Johnson's 27mi/126m, Rampton 15mi/108m)
    await expect(page.locator('article.route-card')).toHaveCount(2);
    expect(Number(await page.locator('#activeFilterCount').textContent())).toBeGreaterThanOrEqual(3);
    errors.assertClean();
  });

  test('T1-RF2-04 @tier1 @m1 Compass direction rose toggling', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const northBtn = page.locator('#dirChecks').getByRole('button', { name: 'North', exact: true });
    const neBtn = page.locator('#dirChecks').getByRole('button', { name: 'Northeast', exact: true });

    await northBtn.click();
    await expect(northBtn).toHaveAttribute('aria-pressed', 'false');
    await neBtn.click();
    await expect(neBtn).toHaveAttribute('aria-pressed', 'false');

    await expect(page.locator('article.route-card')).toHaveCount(4);
    const routeNames = page.locator('article.route-card .route-name');
    await expect(routeNames.filter({ hasText: 'Johnsons Farm (43)' })).toHaveCount(0);
    await expect(routeNames.filter({ hasText: 'Thetford Forest Heath' })).toHaveCount(0);

    await northBtn.click();
    await neBtn.click();
    await expect(northBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('article.route-card')).toHaveCount(6);
    errors.assertClean();
  });

  test('T1-RF2-05 @tier1 @m1 Busway toggle, Road Closures 3-state & Reset', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#buswayToggle').check({ force: true });
    await expect(page.locator('article.route-card')).toHaveCount(4);
    await expect(
      page.locator('article.route-card .route-name').filter({ hasText: 'Johnsons Farm (43)' })
    ).toHaveCount(0);

    const closuresGroup = page.locator('#closureModeToggle');
    await closuresGroup.getByRole('button', { name: /^off$/i }).click();
    await expect(closuresGroup.getByRole('button', { name: /^off$/i })).toHaveClass(/active/);
    await closuresGroup.getByRole('button', { name: /^all$/i }).click();
    await expect(closuresGroup.getByRole('button', { name: /^all$/i })).toHaveClass(/active/);

    await page.getByRole('button', { name: /reset all filters/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    await expect(page.locator('#activeFilterCount')).toHaveText('0');
    const prefs = await page.evaluate(() => localStorage.getItem('socc_user_prefs'));
    expect(prefs).toBeNull();
    errors.assertClean();
  });

  test('T1-RF2-06 @tier1 @m1 Chronological last_ridden sort & other sorts', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Jan Route,20,100,,10 Jan,NO,15,1.3,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Feb Route,30,100,,3 Feb,NO,15,2.0,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Dec Route,40,100,,22 Dec,NO,15,2.6,3 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Never Ridden Route,50,100,,,NO,15,3.3,4 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#sortSelect').selectOption('last_ridden');
    const names = await page.locator('article.route-card .route-name').allTextContents();
    // Chronological descending (Feb > Jan > Dec > Never ridden), not naive string "3 Feb" > "22 Dec" > "10 Jan"
    expect(names).toEqual(['Feb Route', 'Jan Route', 'Dec Route', 'Never Ridden Route']);

    await page.locator('#sortSelect').selectOption('dist_asc');
    const distAscNames = await page.locator('article.route-card .route-name').allTextContents();
    expect(distAscNames[0]).toBe('Jan Route');
    expect(distAscNames[3]).toBe('Never Ridden Route');
    errors.assertClean();
  });

  test('T2-RF2-01 @tier2 @m1 Slider cross-clamping (distMin > distMax and distMax < distMin)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#distMax').fill('30');
    await page.locator('#distMax').dispatchEvent('input');
    await page.locator('#distMin').fill('40');
    await page.locator('#distMin').dispatchEvent('input');

    await expect
      .poll(async () => {
        const minV = Number(await page.locator('#distMin').inputValue());
        const maxV = Number(await page.locator('#distMax').inputValue());
        return minV <= maxV;
      })
      .toBe(true);

    await page.locator('#distMax').fill('15');
    await page.locator('#distMax').dispatchEvent('input');
    await expect
      .poll(async () => {
        const minV = Number(await page.locator('#distMin').inputValue());
        const maxV = Number(await page.locator('#distMax').inputValue());
        return minV <= maxV;
      })
      .toBe(true);
    errors.assertClean();
  });

  test('T2-RF2-02 @tier2 @m1 Ascent slider cross-clamping & zero-ascent route', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Pan Flat Fen,25,0,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Hilly Ride,40,450,,10 Jan,NO,15,2.5,3 h,S,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#ascentMin').fill('0');
    await page.locator('#ascentMin').dispatchEvent('input');
    await page.locator('#ascentMax').fill('0');
    await page.locator('#ascentMax').dispatchEvent('input');

    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Pan Flat Fen');

    await page.locator('#ascentMin').fill('200');
    await page.locator('#ascentMin').dispatchEvent('input');
    await expect
      .poll(async () => {
        const aMin = Number(await page.locator('#ascentMin').inputValue());
        const aMax = Number(await page.locator('#ascentMax').inputValue());
        return aMin <= aMax;
      })
      .toBe(true);
    errors.assertClean();
  });

  test('T2-RF2-03 @tier2 @m1 All 8 compass directions deselected', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const btns = page.locator('#dirChecks .compass-point');
    const count = await btns.count();
    for (let i = 0; i < count; i++) {
      await btns.nth(i).click();
    }

    await expect(page.locator('.empty-state')).toBeVisible();
    await page.locator('.empty-reset').click();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    for (let i = 0; i < count; i++) {
      await expect(btns.nth(i)).toHaveAttribute('aria-pressed', 'true');
    }
    errors.assertClean();
  });

  test('T2-RF2-04 @tier2 @m1 Inclusive boundary equality (dist === distMin and dist === distMax)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Exact Forty Mile,40,150,,10 Jan,NO,15,2.6,3 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Forty One Mile,41,150,,10 Jan,NO,15,2.7,3 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#distMin').fill('40');
    await page.locator('#distMin').dispatchEvent('input');
    await page.locator('#distMax').fill('40');
    await page.locator('#distMax').dispatchEvent('input');

    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Exact Forty Mile');
    errors.assertClean();
  });

  test('T2-RF2-05 @tier2 @m1 MTB vs Road vs Gravel strictness', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Pure Road,25,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,MTB,YES,Pure MTB,18,220,,10 Jan,NO,12,1.5,2 h,NE,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Gravel,YES,Pure Gravel,22,140,,10 Jan,NO,13,1.6,2 h,E,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,,YES,Untyped Track,15,50,,10 Jan,NO,14,1.1,1 h,S,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await expect(page.locator('#hero-mtb')).toHaveText('1');
    await page.locator('#typeToggle').getByRole('button', { name: /mtb/i }).click();

    await expect(page.locator('article.route-card')).toHaveCount(1);
    const routeNames = page.locator('article.route-card .route-name');
    await expect(routeNames.filter({ hasText: 'Pure MTB' })).toHaveCount(1);
    await expect(routeNames.filter({ hasText: 'Pure Road' })).toHaveCount(0);
    await expect(routeNames.filter({ hasText: 'Untyped Track' })).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF2-06 @tier2 @m1 Corrupted socc_user_prefs JSON in localStorage', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.addInitScript(() => {
      localStorage.setItem('socc_user_prefs', '{bad json');
    });
    await installNetworkStubs(page, { resetStorage: false });

    await page.goto(appUrl());
    await waitForRouteCards(page);
    await expect(page.locator('article.route-card')).toHaveCount(6);
    await expect(page.locator('#activeFilterCount')).toHaveText('0');
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF3 — Weather Strip, Ride Planner, Find My Ride & Compare Modal
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF3 — Weather, Ride Planner, Find My Ride & Compare', () => {
  test('T1-RF3-01 @tier1 @m1 7-day weather strip & Sunday highlight', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const days = page.locator('#weatherStrip .weather-day');
    await expect(days).toHaveCount(7);
    const sunday = page.locator('#weatherStrip .weather-day.sunday-highlight');
    await expect(sunday).toContainText('★');
    await expect(sunday).toHaveClass(/day-selected/);
    await expect(page.locator('#plannerHeading')).toHaveText("This Sunday's Ride");
    errors.assertClean();
  });

  test('T1-RF3-02 @tier1 @m1 Clicking weather day updates Planner & card badges', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const initialAdvice = await page.locator('#plannerAdvice').textContent();
    await page.locator('#weatherStrip').getByRole('button', { name: /wed/i }).click();

    await expect(page.locator('#plannerHeading')).toHaveText("This Wednesday's Ride");
    const updatedAdvice = await page.locator('#plannerAdvice').textContent();
    expect(updatedAdvice).not.toBe(initialAdvice);
    await expect(page.locator('.card-weather-row').first()).toContainText('18 mph');
    errors.assertClean();
  });

  test('T1-RF3-03 @tier1 @m1 Ride Planner target distance slider & steppers', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const stepPlus = page.locator('[data-planner-step="5"]');
    await stepPlus.click();
    await expect(page.locator('#plannerDistVal')).toHaveText('45 mi');

    await page.locator('#plannerDist').fill('60');
    await page.locator('#plannerDist').dispatchEvent('input');
    await expect(page.locator('#plannerDistVal')).toHaveText('60 mi');
    await expect(page.locator('#plannerPicks .pick-card').first()).toBeVisible();

    await page.reload();
    await waitForRouteCards(page);
    await expect(page.locator('#plannerDistVal')).toHaveText('60 mi');
    errors.assertClean();
  });

  test('T1-RF3-04 @tier1 @m1 Find My Ride panel scoring & score persistence', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const toggle = page.locator('#findRideToggle');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await page.locator('#fmrDist').fill('50');
    await page.locator('#fmrDist').dispatchEvent('input');
    await page.getByRole('radiogroup', { name: /cafe preference/i }).getByRole('radio', { name: /yes please/i }).click();
    await page.getByRole('radiogroup', { name: /difficulty preference/i }).getByRole('radio', { name: /challenge/i }).click();
    await page.locator('#fmrSearch').click();

    await expect(page.locator('#fmrResultMsg')).toContainText(/6 routes scored/i);
    await expect(page.locator('#sortSelect')).toHaveValue('fmr_score');

    const firstCardScoreBefore = await page.locator('article.route-card .card-match-score').first().textContent();
    await page.locator('#buswayToggle').check({ force: true });
    await expect(page.locator('#sortSelect')).toHaveValue('fmr_score');
    await expect(page.locator('article.route-card .card-match-score').first()).toContainText('% match');
    expect(firstCardScoreBefore).toMatch(/\d+%/);
    errors.assertClean();
  });

  test('T1-RF3-05 @tier1 @m1 Compare 2-3 routes, modal table & overlaid elevation chart', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await cmpButtons.nth(1).click();
    await cmpButtons.nth(2).click();

    await expect(page.locator('#compareBar .compare-chip')).toHaveCount(3);
    await page.locator('#compareBtn').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.locator('.compare-table')).toContainText('Distance');
    await expect(dialog.locator('.compare-table')).toContainText('Ascent');
    await expect(dialog.locator('.compare-table')).toContainText('Wind');
    await expect(dialog.locator('.compare-table')).toContainText('Match');
    await expect(dialog.locator('#compareElevChart')).toBeVisible();

    await dialog.getByRole('button', { name: /close/i }).click();
    await expect(dialog).not.toBeVisible();
    errors.assertClean();
  });

  test('T2-RF3-01 @tier2 @m1 Compare limit toast on 4th route', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await cmpButtons.nth(1).click();
    await cmpButtons.nth(2).click();
    await cmpButtons.nth(3).click();

    await expect(page.locator('#socc-toast')).toContainText(/3 routes/i);
    await expect(page.locator('#compareBar .compare-chip')).toHaveCount(3);
    await expect(cmpButtons.nth(3)).not.toHaveClass(/active/);
    errors.assertClean();
  });

  test('T2-RF3-02 @tier2 @m1 Compare with routes lacking GPX elevation', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,No GPX Alpha,25,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,No GPX Beta,35,150,,12 Jan,NO,15,2.2,2.5 h,S,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await cmpButtons.nth(1).click();
    await page.locator('#compareBtn').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/no gpx elevation data available/i);
    errors.assertClean();
  });

  test('T2-RF3-03 @tier2 @m1 Open-Meteo weather API failure (HTTP 500)', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page, { weatherStatus: 500 });

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await expect(page.locator('#weatherStrip')).toContainText(/weather unavailable/i);
    await expect(page.locator('#plannerAdvice')).toContainText(/distance match only/i);
    await expect(page.locator('#plannerPicks .pick-card').first()).toBeVisible();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    expect(errors.pageErrors).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
  });

  test('T2-RF3-04 @tier2 @m1 FMR extreme sliders (dist=10, time=1 vs dist=130, time=8)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('#findRideToggle').click();
    await page.locator('#fmrDist').fill('10');
    await page.locator('#fmrDist').dispatchEvent('input');
    await page.locator('#fmrTime').fill('1');
    await page.locator('#fmrTime').dispatchEvent('input');
    await page.locator('#fmrSearch').click();

    await expect(page.locator('#fmrResultMsg')).toContainText(/routes scored/i);
    await expect(page.locator('article.route-card .route-name').first()).toHaveText(/Rampton|Thetford/i);

    await page.locator('#fmrDist').fill('130');
    await page.locator('#fmrDist').dispatchEvent('input');
    await page.locator('#fmrTime').fill('8');
    await page.locator('#fmrTime').dispatchEvent('input');
    await page.locator('#fmrSearch').click();

    await expect(page.locator('article.route-card .route-name').first()).toHaveText(/Roastery|Johnsons Farm/i);
    const pctTexts = await page.locator('article.route-card .match-num').allTextContents();
    for (const p of pctTexts) {
      const n = parseInt(p, 10);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(100);
    }
    errors.assertClean();
  });

  test('T2-RF3-05 @tier2 @m1 Compare button disabled when <2 routes selected & backdrop click closes', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await expect(page.locator('#compareBtn')).toBeDisabled();

    await cmpButtons.nth(1).click();
    await expect(page.locator('#compareBtn')).toBeEnabled();

    await page.locator('#compareBtn').click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.locator('#compareOverlay').click({ position: { x: 5, y: 5 } });
    await expect(page.getByRole('dialog')).not.toBeVisible();
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF5 — Security, Accessibility & UI Polish (Route Finder)
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF5 — Security, Accessibility & UI Polish (Route Finder)', () => {
  test('T1-RF5-01 @tier1 @m1 XSS payload escaping in Route Finder CSV fields', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,"<img src=x onerror=""window.__xss=1"">Bad Route",25,100,https://connect.garmin.com,10 Jan,NO,15,1.5,"<script>window.__xss=2</script>2h",N,"<img src=x onerror=""window.__xss=3"">Watch out",Club,52.3063,-0.0004,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,"<img src=x onerror=""window.__xss=4"">Evil Cafe",9am,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = page.locator('article.route-card').first();
    await expect(card).toContainText('<img src=x onerror="window.__xss=1">Bad Route');
    await expect(card).toContainText('<img src=x onerror="window.__xss=3">Watch out');
    const xssVal = await page.evaluate(() => window.__xss);
    expect(xssVal).toBeUndefined();
    errors.assertClean();
  });

  test('T1-RF5-02 @tier1 @m1 safeUrl() blocks javascript: / data: URLs', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Unsafe Links Route,25,100,javascript:alert(1),10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,Bad Cafe,9am,"data:text/html,<script>alert(1)</script>"',
      'Cambridge Core,Road,YES,Safe Links Route,26,110,https://connect.garmin.com/modern/course/123,11 Jan,NO,15,1.6,2 h,S,,Club,52.3063,-0.0004,,Good Cafe,9am,"https://maps.google.com/?q=52.3,-0.01"',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const unsafeCard = routeCard(page, 'Unsafe Links Route');
    const badLinks = await unsafeCard.locator('a').evaluateAll((els) =>
      els.map((a) => a.getAttribute('href') || '')
    );
    for (const href of badLinks) {
      expect(href.toLowerCase()).not.toMatch(/^\s*(javascript|data|vbscript):/);
    }

    const safeCard = routeCard(page, /^Safe Links Route$/);
    await expect(safeCard).toHaveCount(1);
    await expect(safeCard.getByRole('link', { name: /garmin connect/i })).toHaveAttribute('rel', /noopener/);
    errors.assertClean();
  });

  test('T1-RF5-03 @tier1 @m1 Dialog ARIA & Escape key dismissal on Compare modal', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.locator('.compare-toggle').nth(0).click();
    await page.locator('.compare-toggle').nth(1).click();
    await page.locator('#compareBtn').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    errors.assertClean();
  });

  test('T1-RF5-04 @tier1 @m1 Disabled GPX download semantics & keyboard navigation', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,No GPX Route,25,100,,10 Jan,NO,15,1.5,2 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const gpxCtrl = page.locator('article.route-card').first().locator('.btn-gpx');
    await expect(gpxCtrl).toHaveAttribute('aria-disabled', 'true');

    const northBtn = page.locator('#dirChecks').getByRole('button', { name: 'North', exact: true });
    await northBtn.focus();
    await page.keyboard.press('Enter');
    await expect(northBtn).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Space');
    await expect(northBtn).toHaveAttribute('aria-pressed', 'true');
    errors.assertClean();
  });

  test('T1-RF5-05 @tier1 @m1 Mobile viewport layout & >=44px touch targets', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);

    const filterToggleBox = await page.locator('#filterToggle').boundingBox();
    expect(filterToggleBox.height).toBeGreaterThanOrEqual(44);

    const tabListBox = await page.locator('#tabList').boundingBox();
    expect(tabListBox.height).toBeGreaterThanOrEqual(44);
    errors.assertClean();
  });

  test('T2-RF5-03 @tier2 @m1 Extremely long route name (150+ chars)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const longName = 'Supercalifragilisticexpialidocious Cambridgeshire Fenland And Chiltern Borders Epic Century Loop '.repeat(2).trim();
    const csv = [
      CSV_HEADER,
      `Cambridge Core,Road,YES,"${longName}",102,450,,10 Jan,NO,16,6.3,7 h,NW,,Club,52.3063,-0.0004,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,`,
      'Cambridge Core,Road,YES,Second Route,30,100,,10 Jan,NO,15,2.0,2 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await page.setViewportSize({ width: 375, height: 812 });
    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);
    errors.assertClean();
  });

  test('T2-RF5-04 @tier2 @m1 Special characters (&, apostrophe, quotes, unicode emoji) across UI', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,"Linton & Bartlow — ""Fast"" 🚴",34,210,,10 Jan,NO,16,2.1,2 h 40 min,SE,,Club,52.3063,-0.0004,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
      'Cambridge Core,Road,YES,Plain Partner,25,100,,11 Jan,NO,15,1.6,2 h,N,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    const card = routeCard(page, 'Linton & Bartlow');
    await expect(card.locator('.route-name')).toHaveText('Linton & Bartlow — "Fast" 🚴');

    await page.locator('.compare-toggle').nth(0).click();
    await page.locator('.compare-toggle').nth(1).click();
    await page.locator('#compareBtn').click();
    await expect(page.getByRole('dialog')).toContainText('Linton & Bartlow — "Fast" 🚴');
    errors.assertClean();
  });

  test('T2-RF5-05 @tier2 @m1 Keyboard-only activation of weather strip days and #dropZone', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForRouteCards(page);

    const wedDay = page.locator('#weatherStrip .weather-day', { hasText: /wed/i });
    await wedDay.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#plannerHeading')).toHaveText("This Wednesday's Ride");

    await page.goto(appUrl('route-analyser.html'));
    const dropZone = page.locator('#dropZone');
    await expect(dropZone).toHaveAttribute('role', 'button');
    await expect(dropZone).toHaveAttribute('tabindex', '0');
    await dropZone.focus();
    await expect(dropZone).toBeFocused();
    errors.assertClean();
  });

  test('T2-RF5-06 @tier2 @m1 XSS payload escaping & javascript: URL blocking in cafes.csv', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const evilCafesCsv = [
      'N1,Village,Name,Rating,Notes,Saturday,Sunday opening time,Lat,Long,Website',
      '1,"<img src=x onerror=""window.__cafeCsvXss=1"">BadVillage","<img src=x onerror=""window.__cafeCsvXss=2"">EvilCafe",5,"<script>window.__cafeCsvXss=3</script>BadNotes",09:00-16:00,09:00-15:00,52.3063,-0.0004,javascript:alert(1)',
    ].join('\n');

    await installNetworkStubs(page, { cafesCsv: evilCafesCsv });
    await page.goto(appUrl());
    await waitForRouteCards(page);

    await page.getByRole('tab', { name: /map/i }).click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();
    await page.getByRole('group', { name: /map display/i }).getByRole('button', { name: /cafés/i }).click();

    const cafeMarker = page.locator('#masterMap .cafe-marker').first();
    await expect(cafeMarker).toBeVisible({ timeout: 10000 });
    await cafeMarker.click();

    const popup = page.locator('#masterMap .leaflet-popup-content').first();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('EvilCafe');
    await expect(popup).toContainText('BadVillage');
    await expect(popup).toContainText('BadNotes');
    await expect(popup.locator('a[href^="javascript:"]')).toHaveCount(0);

    const xssVal = await page.evaluate(() => window.__cafeCsvXss);
    expect(xssVal).toBeUndefined();
    errors.assertClean();
  });
});
