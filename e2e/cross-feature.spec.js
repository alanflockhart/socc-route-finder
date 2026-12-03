import { test, expect } from '@playwright/test';
import {
  installNetworkStubs,
  attachErrorCollectors,
  appUrl,
  gpxFixturePath,
} from './helpers/network-stubs.js';

const CSV_HEADER =
  'Region,Type,Ridable,Route Name,Distance miles,Ascent (per Garmin),Garmin Connect Link,Last Ride,Busway Segment,Speed,Time,Time inc 30 minute coffee stop,Direction,Notes,Source,Start_lat,Start_long,gpx_url,cafe_name,cafe_hours,cafe_maps_url';

async function waitForCards(page) {
  await expect(page.locator('article.route-card').first()).toBeVisible({ timeout: 15000 });
}

function routeCard(page, name) {
  return page
    .locator('article.route-card')
    .filter({ has: page.locator('.route-name', { hasText: name }) });
}

function cardOverlapBadge(card) {
  return card.locator('[class*="overlap" i], [data-overlap]').filter({ hasText: /overlap|share/i });
}

test.describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  test('T3-01 @tier3 @m2 RF2 Filters + RF7 Overlap Warnings', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Johnsons 27,27.02,126,,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
      'Cambridge Core,Road,YES,Johnsons 43,42.97,144,,3 Feb,NO,16.0,2.69,3 h,N,,Club,52.30625,-0.00047,/gpx/COURSE_270755289-JohnsonsFarm(43).gpx,,,',
      'Cambridge Core,Road,YES,Roastery 45,44.88,328,,22 Dec,NO,15.5,2.90,3 h 25 min,SE,,Club,52.30627,-0.00041,/gpx/COURSE_253592722_TheRoastery(45-C).gpx,,,',
      'Cambridge Core,MTB,YES,Thetford 18,18.43,339,,10 Jan,NO,11.5,1.60,2 h,NE,,Club,52.41857,0.63576,/gpx/COURSE_435000025_Thetford-ForestHeath(18).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);

    const overlapToggle = page.getByRole('checkbox', { name: /overlap/i }).first();
    if (await overlapToggle.count()) {
      if (!(await overlapToggle.isChecked())) await overlapToggle.check({ force: true });
    }
    const ignoreInput = page
      .locator('input')
      .and(page.getByLabel(/ignore.*mile|initial.*ignore|skip.*initial/i))
      .first();
    await ignoreInput.fill('2');
    await ignoreInput.dispatchEvent('input');
    const win5 = page.getByRole('button', { name: /^\s*5\s*(mi|miles)?\s*$/i }).first();
    await expect(win5).toBeVisible();
    await win5.click();

    await page.locator('#typeToggle').getByRole('button', { name: /road/i }).click();
    await page.locator('#distMin').fill('40');
    await page.locator('#distMin').dispatchEvent('input');

    await expect(page.locator('article.route-card')).toHaveCount(2);
    await expect(page.locator('#resultCount')).toContainText('2 of 4');
    const j43 = routeCard(page, 'Johnsons 43');
    await expect(cardOverlapBadge(j43).first()).toBeVisible();
    errors.assertClean();
  });

  test('T3-02 @tier3 @m2 RF6 Overlap Config + RF1 List/Map Views', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    const overlapToggle = page.getByRole('checkbox', { name: /overlap/i }).first();
    if (await overlapToggle.count()) {
      if (!(await overlapToggle.isChecked())) await overlapToggle.check({ force: true });
    }
    const ignoreInput = page
      .locator('input')
      .and(page.getByLabel(/ignore.*mile|initial.*ignore|skip.*initial/i))
      .first();
    await ignoreInput.fill('3');
    await ignoreInput.dispatchEvent('input');
    await ignoreInput.dispatchEvent('change');

    await page.locator('#tabMap').click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();
    await expect(page.locator('#masterMap .leaflet-interactive').first()).toBeVisible();

    await page.locator('#tabList').click();
    await expect(page.locator('#listPanel')).toBeVisible();
    await expect(ignoreInput).toHaveValue('3');
    errors.assertClean();
  });

  test('T3-03 @tier3 @m1 RF3 Weather Day + RF3 Find My Ride Persistence', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await page.locator('#weatherStrip').getByRole('button', { name: /wed/i }).click();
    await expect(page.locator('#plannerHeading')).toHaveText("This Wednesday's Ride");

    await page.locator('#findRideToggle').click();
    await page.locator('#fmrDist').fill('45');
    await page.locator('#fmrDist').dispatchEvent('input');
    await page.locator('#fmrSearch').click();

    await expect(page.locator('#fmrResultMsg')).toContainText(/routes scored/i);
    await expect(page.locator('#sortSelect')).toHaveValue('fmr_score');

    await page.locator('#buswayToggle').check({ force: true });
    await expect(page.locator('#sortSelect')).toHaveValue('fmr_score');
    await expect(page.locator('article.route-card .card-match-score').first()).toContainText('% match');
    errors.assertClean();
  });

  test('T3-04 @tier3 @m1 RF2 Filters + RF3 Route Comparison', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await page.locator('#typeToggle').getByRole('button', { name: /mtb/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(2);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await cmpButtons.nth(1).click();
    await page.locator('#compareBtn').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /close/i }).click();
    await expect(dialog).not.toBeVisible();

    await page.getByRole('button', { name: /reset all filters/i }).click();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    errors.assertClean();
  });

  test('T3-05 @tier3 @m1 RF1 Card GPX URL + RF4 Route Analyser ?gpx= Link', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    const card = routeCard(page, "Johnson's Old Hurst (27)");
    const gpxHref = await card.locator('.btn-gpx').getAttribute('href');
    expect(gpxHref).toContain('COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await page.goto(appUrl(`route-analyser.html?gpx=${encodeURIComponent(gpxHref)}`));
    await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#statDist')).toContainText('27.0 mi');
    await expect(page.locator('#elevChart')).toBeVisible();
    errors.assertClean();
  });

  test('T3-06 @tier3 @m1 RF1 Card Map + RF2 Closure Mode Toggle', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    const card = routeCard(page, "Johnson's Old Hurst (27)");
    await card.getByRole('button', { name: /view on map/i }).click();
    await expect(card.locator('.map-panel.open')).toBeVisible();

    const closuresGroup = page.locator('#closureModeToggle');
    await closuresGroup.getByRole('button', { name: /^off$/i }).click();
    await expect(closuresGroup.getByRole('button', { name: /^off$/i })).toHaveClass(/active/);

    await closuresGroup.getByRole('button', { name: /^all$/i }).click();
    await expect(closuresGroup.getByRole('button', { name: /^all$/i })).toHaveClass(/active/);
    errors.assertClean();
  });

  test('T3-07 @tier3 @m1 RF2 Region Switch + Distance Ceiling + RF1 Map Fit', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Cambs Short,20,80,,10 Jan,NO,15,1.3,2 h,N,,Club,52.3063,-0.0004,,,,',
      'Mallorca,Road,YES,Mallorca Mountain 75,75,2100,,12 Feb,NO,14,5.3,6 h,NW,,Club,39.827,2.799,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);

    await page.locator('#distMax').fill('25');
    await page.locator('#distMax').dispatchEvent('input');

    await page.locator('#regionSelect').selectOption('Mallorca');
    await expect(page.locator('article.route-card')).toHaveCount(1);
    await expect(page.locator('article.route-card .route-name').first()).toContainText('Mallorca Mountain 75');

    await page.locator('#tabMap').click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();
    await expect(page.locator('#masterMap .leaflet-interactive').first()).toBeVisible();
    errors.assertClean();
  });

  test('T3-08 @tier3 @m1 RF4 Speed Slider + Weather Date + Wind Analysis', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await page
      .locator('#fileInput')
      .setInputFiles(gpxFixturePath('COURSE_417699358_JohnsonsOldHurst(27).gpx'));
    await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });

    await page.locator('#speedSlider').fill('15.5');
    await page.locator('#speedSlider').dispatchEvent('input');
    await expect(page.locator('#speedVal')).toHaveText('15.5 mph');

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await page.locator('#weatherDate').fill(tomorrow);
    await page.locator('#weatherDate').dispatchEvent('change');

    await expect(page.locator('#weatherContent .hour-card').first()).toBeVisible();
    await expect(page.locator('#windContent')).toContainText(/tailwind|headwind|crosswind/i);
    errors.assertClean();
  });

  test('T3-09 @tier3 @m3 @m4 RF8 GPX Auto-Extract + RF9 Map Picker Override + RF10 PR Preview', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(gpxFixturePath('COURSE_417699358_JohnsonsOldHurst(27).gpx'));

    const endLat = page.getByLabel(/end lat/i).first();
    const origEndLat = await endLat.inputValue();

    const setEndBtn = page.getByRole('button', { name: /set as end|pick end/i }).first();
    await setEndBtn.click();
    await page.locator('.leaflet-container').first().click({ position: { x: 160, y: 140 } });
    if ((await endLat.inputValue()) === origEndLat) {
      await setEndBtn.click();
    }
    const overriddenEndLat = await endLat.inputValue();
    expect(overriddenEndLat).not.toBe(origEndLat);

    const cafeModeBtn = page.getByRole('button', { name: /cafe|waypoint/i }).first();
    if (await cafeModeBtn.count()) await cafeModeBtn.click();
    await page.locator('.leaflet-container').first().click({ position: { x: 110, y: 110 } });
    await page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first().fill('Map Picked Cafe');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();

    await page.getByRole('button', { name: /preview|dry.?run/i }).first().click();
    await expect(page.locator('main')).toContainText('Map Picked Cafe');
    await expect(page.locator('main')).toContainText(/submissions\/.*\.json/i);
    errors.assertClean();
  });

  test('T3-10 @tier3 @m3 @m4 RF8 Smart Paste + RF9 Map Picker Sync', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    const pasteInput = page.getByLabel(/paste.*coord|coordinate.*url|smart.*coord|quick.*paste/i).first();
    await pasteInput.fill('52.2500, 0.1200');
    await pasteInput.dispatchEvent('input');
    await pasteInput.dispatchEvent('change');
    const parseBtn = page.getByRole('button', { name: /apply|parse|extract/i }).first();
    if (await parseBtn.count()) await parseBtn.click();

    await expect
      .poll(async () =>
        page.locator('main').evaluate((mainEl) => {
          const hasText = /52\.25/.test(mainEl.textContent || '') && /0\.12/.test(mainEl.textContent || '');
          if (hasText) return true;
          const coordInputs = Array.from(
            mainEl.querySelectorAll(
              'input[id*="lat" i], input[id*="lon" i], input[id*="lng" i], input[name*="lat" i], input[name*="lon" i], input[name*="lng" i], input[aria-label*="lat" i], input[aria-label*="lon" i], input[aria-label*="lng" i]'
            )
          );
          const hasLat = coordInputs.some((el) => /52\.25/.test(el.value || ''));
          const hasLon = coordInputs.some((el) => /0\.12/.test(el.value || ''));
          return hasLat && hasLon;
        })
      )
      .toBe(true);
    await expect(page.locator('.leaflet-container .leaflet-marker-icon').first()).toBeVisible();
    errors.assertClean();
  });

  test('T3-11 @tier3 @m2 @m4 RF10 Upload Submission + RF7 Web-UI-Only Overlap Separation', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(gpxFixturePath('COURSE_253592722_TheRoastery(45-C).gpx'));

    const typeSel = page.getByLabel(/route type|^type$/i).first();
    if (await typeSel.count()) await typeSel.selectOption('Road');

    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBeGreaterThan(0);

    const text = (await page.locator('main').textContent()).toLowerCase();
    expect(text).not.toContain('overlap warning');
    expect(text).not.toContain('shares corridor');
    errors.assertClean();
  });

  test('T3-12 @tier3 @m1 RF1 localStorage Prefs + Reload Persistence', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await page.locator('#typeToggle').getByRole('button', { name: /gravel/i }).click();
    await page.locator('#dirChecks').getByRole('button', { name: 'South', exact: true }).click();
    await page.locator('#sortSelect').selectOption('dist_asc');
    await page.locator('#distMin').fill('15');
    await page.locator('#distMin').dispatchEvent('input');

    await page.reload();
    await waitForCards(page);

    await expect(page.locator('#typeToggle').getByRole('button', { name: /gravel/i })).toHaveClass(/active/);
    await expect(page.locator('#dirChecks').getByRole('button', { name: 'South', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#sortSelect')).toHaveValue('dist_asc');
    await expect(page.locator('#distMinVal')).toHaveText('15 mi');
    expect(Number(await page.locator('#activeFilterCount').textContent())).toBeGreaterThanOrEqual(3);
    errors.assertClean();
  });
});
