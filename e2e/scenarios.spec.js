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

test.describe('Tier 4 — Real-World Application Scenarios', () => {
  test('T4-01 @tier4 @m1 @m2 Club Ride Leader Picks Non-Overlapping 60-Mile Sunday Ride', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (txt) => {
            window.__leaderShare = txt;
          },
        },
      });
    });

    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Sixty (60),60.0,320,,18 Jan,NO,15.0,4.0,4 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,Wimpole Cafe,Daily 9-4,',
      'Cambridge Core,Road,YES,Corridor Seventy-Eight (78),78.0,410,,12 Jan,NO,15.5,5.0,5 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-18mi.gpx,Wimpole Cafe,Daily 9-4,',
      'Cambridge Core,Road,YES,Clean Sixty Solo,60.0,320,,5 Jan,NO,16.0,3.75,4 h 10 min,NE,,Club,52.41857,0.63576,/gpx/COURSE_435000025_Thetford-ForestHeath(18).gpx,Brandon Visitor Cafe,Sat-Sun 9-4,',
      'Cambridge Core,Road,YES,Busway Sixty,58.0,210,,10 Jan,YES,16.0,3.6,4 h,W,,Club,52.3063,-0.0004,,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);

    await expect(page.locator('#plannerHeading')).toHaveText("This Sunday's Ride");
    await page.locator('#plannerDist').fill('60');
    await page.locator('#plannerDist').dispatchEvent('input');
    await expect(page.locator('#plannerDistVal')).toHaveText('60 mi');

    await page.locator('#typeToggle').getByRole('button', { name: /road/i }).click();
    await page.locator('#distMin').fill('50');
    await page.locator('#distMin').dispatchEvent('input');
    await page.locator('#distMax').fill('70');
    await page.locator('#distMax').dispatchEvent('input');
    await page.locator('#buswayToggle').check({ force: true });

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
    const win15 = page.getByRole('button', { name: /^\s*15\s*(mi|miles)?\s*$/i }).first();
    await expect(win15).toBeVisible();
    await win15.click();

    await expect(page.locator('article.route-card')).toHaveCount(2);
    const cleanCard = routeCard(page, 'Clean Sixty Solo');
    const corridor60 = routeCard(page, 'Corridor Sixty (60)');
    // Corridor Seventy-Eight (78) is filtered out by distMax=70, yet catalog-wide allRoutes evaluation keeps Corridor Sixty's 18 mi overlap badge
    await expect(cardOverlapBadge(corridor60).first()).toBeVisible();
    await expect(cardOverlapBadge(cleanCard)).toHaveCount(0);

    await cleanCard.getByRole('button', { name: /view on map/i }).click();
    await expect(cleanCard.locator('.leaflet-container')).toBeVisible();
    await expect(cleanCard.locator('canvas')).toBeVisible();

    await cleanCard.getByRole('button', { name: /share/i }).click();
    expect(await page.evaluate(() => window.__leaderShare)).toContain('#clean-sixty-solo');
    errors.assertClean();
  });

  test('T4-02 @tier4 @m3 @m4 New Non-Technical Coordinator Uploads GPX, Picks Cafe & Generates PR', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await page.getByRole('navigation').getByRole('link', { name: /submit.*route/i }).click();
    await expect(page).toHaveURL(/submit-route\.html/);

    const guideTrigger = page
      .locator('summary, button')
      .filter({ hasText: /find.*coord|lookup|get coordinates|coordinate guide/i })
      .first();
    await guideTrigger.click();
    await expect(page.locator('main')).toContainText(/Google Maps/i);

    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(gpxFixturePath('COURSE_417699358_JohnsonsOldHurst(27).gpx'));

    await expect(page.getByLabel(/route name/i).first()).toHaveValue(/Johnson's Old Hurst/i);
    await expect(page.getByLabel(/start lat/i).first()).toHaveValue(/^52\.3063/);
    await expect(page.locator('main')).toContainText("Johnson's");

    await page.locator('.leaflet-container').first().click({ position: { x: 135, y: 115 } });
    await page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first().fill('Coordinator Extra Stop');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();

    const typeSel = page.getByLabel(/route type|^type$/i).first();
    if (await typeSel.count()) await typeSel.selectOption('Road');
    const notesField = page.getByLabel(/notes/i).first();
    if (await notesField.count()) await notesField.fill('Steady Sunday social pace');

    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBeGreaterThan(0);

    await expect(page.getByRole('link', { name: /pull\/999|view pr|pull request/i }).first()).toBeVisible();
    await expect(page.locator('main')).toContainText(/public\/gpx\//i);
    expect((await page.locator('main').textContent()).toLowerCase()).not.toContain('overlap warning');
    errors.assertClean();
  });

  test('T4-03 @tier4 @m1 Rider Analyses External GPX, Adjusts Speed, Weather & OSM Cafe Window', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('route-analyser.html'));
    await page
      .locator('#fileInput')
      .setInputFiles(gpxFixturePath('COURSE_253592722_TheRoastery(45-C).gpx'));
    await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });

    await expect(page.locator('#statDist')).toContainText(/44\.9|45\.0/);
    await expect(page.locator('#routeTitle')).toHaveText('The Roastery (45m-C)');
    await expect(page.locator('#elevChart')).toBeVisible();

    await page.locator('#speedSlider').fill('15');
    await page.locator('#speedSlider').dispatchEvent('input');
    await expect(page.locator('#speedVal')).toHaveText('15.0 mph');
    await expect(page.locator('#statTime')).toContainText('3h 0m');

    const nextDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await page.locator('#weatherDate').fill(nextDate);
    await page.locator('#weatherDate').dispatchEvent('change');
    await expect(page.locator('#weatherContent .hour-card').first()).toBeVisible();
    await expect(page.locator('#windContent')).toContainText(/tailwind|headwind|crosswind/i);

    const qBefore = stubs.getOverpassQueries().length;
    await page.locator('#cafeWindowStart').fill('15');
    await page.locator('#cafeWindowStart').dispatchEvent('input');
    await page.locator('#cafeWindowEnd').fill('35');
    await page.locator('#cafeWindowEnd').dispatchEvent('input');
    await expect.poll(() => stubs.getOverpassQueries().length, { timeout: 5000 }).toBeGreaterThan(qBefore);

    await page.locator('#closuresToggle').click();
    await page.locator('#soccCafesToggle').click();
    await expect(page.locator('#closuresToggle')).not.toHaveClass(/active/);
    await expect(page.locator('#soccCafesToggle')).not.toHaveClass(/active/);
    errors.assertClean();
  });

  test('T4-04 @tier4 @m2 Club Admin Audits 5 / 15 / 20 Mile Overlap Windows Across Club Catalog', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Rollout A,20.0,100,,10 Jan,NO,15,1.3,2 h,NW,,Club,52.3063,-0.0004,/gpx/synth-rollout-a.gpx,,,',
      'Cambridge Core,Road,YES,Rollout B,20.0,100,,11 Jan,NO,15,1.3,2 h,NE,,Club,52.3063,-0.0004,/gpx/synth-rollout-b.gpx,,,',
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 10mi,27.95,100,,12 Jan,NO,15,1.9,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 22mi,31.96,100,,14 Jan,NO,15,2.1,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-22mi.gpx,,,',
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

    const rolloutA = routeCard(page, 'Rollout A');
    const c10 = routeCard(page, 'Corridor 10mi');
    const c22 = routeCard(page, 'Corridor 22mi');

    await page.getByRole('button', { name: /^\s*5\s*(mi|miles)?\s*$/i }).first().click();
    await expect(cardOverlapBadge(rolloutA)).toHaveCount(0);
    await expect(cardOverlapBadge(c10).first()).toBeVisible();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();

    await page.getByRole('button', { name: /^\s*15\s*(mi|miles)?\s*$/i }).first().click();
    await expect(cardOverlapBadge(c10)).toHaveCount(0);
    await expect(cardOverlapBadge(c22).first()).toBeVisible();

    await page.getByRole('button', { name: /^\s*20\s*(mi|miles)?\s*$/i }).first().click();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();

    await ignoreInput.fill('0');
    await ignoreInput.dispatchEvent('input');
    const customWin = page
      .locator('input')
      .and(page.getByLabel(/custom.*window|overlap window|window.*mile/i))
      .first();
    await customWin.fill('1.5');
    await customWin.dispatchEvent('input');
    await expect(cardOverlapBadge(rolloutA).first()).toBeVisible();

    await page.locator('#tabMap').click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();
    errors.assertClean();
  });

  test('T4-05 @tier4 @m1 Rider Shortlists, Compares 3 Routes & Deep-Links to Analyser', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await page.locator('#findRideToggle').click();
    await page.locator('#fmrDist').fill('45');
    await page.locator('#fmrDist').dispatchEvent('input');
    await page.getByRole('radiogroup', { name: /cafe preference/i }).getByRole('radio', { name: /yes please/i }).click();
    await page.locator('#fmrSearch').click();
    await expect(page.locator('#fmrResultMsg')).toContainText(/6 routes scored/i);

    const cmpButtons = page.locator('.compare-toggle');
    await cmpButtons.nth(0).click();
    await cmpButtons.nth(1).click();
    await cmpButtons.nth(2).click();
    await cmpButtons.nth(3).click();
    await expect(page.locator('#socc-toast')).toContainText(/3 routes/i);

    await page.locator('#compareBtn').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#compareElevChart')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();

    const firstGpxHref = await page.locator('article.route-card .btn-gpx').first().getAttribute('href');
    await page.goto(appUrl(`route-analyser.html?gpx=${encodeURIComponent(firstGpxHref)}`));
    await expect(page.locator('#analysisSection')).toBeVisible({ timeout: 15000 });
    errors.assertClean();
  });

  test('T4-06 @tier4 @m1 @m2 Mobile Rider Journey (375x812) with Filter Persistence & Reload', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);

    const toggleBox = await page.locator('#filterToggle').boundingBox();
    expect(toggleBox.height).toBeGreaterThanOrEqual(44);

    await page.locator('#filterToggle').click();
    await expect(page.locator('#sidebarBody')).toHaveClass(/open/);
    await page.locator('#typeToggle').getByRole('button', { name: /gravel/i }).click();
    await page.locator('#distMax').fill('40');
    await page.locator('#distMax').dispatchEvent('input');
    expect(Number(await page.locator('#activeFilterCount').textContent())).toBeGreaterThanOrEqual(1);

    await page.locator('#tabMap').click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();

    await page.reload();
    await waitForCards(page);
    await page.locator('#filterToggle').click();
    await expect(page.locator('#sidebarBody')).toHaveClass(/open/);
    await expect(page.locator('#typeToggle').getByRole('button', { name: /gravel/i })).toHaveClass(/active/);

    await page.locator('#mobileResetBtn').click();
    await expect(page.locator('article.route-card')).toHaveCount(6);
    await expect(page.locator('#activeFilterCount')).toHaveText('0');
    errors.assertClean();
  });
});
