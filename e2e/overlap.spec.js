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

function getIgnoreMilesInput(page) {
  return page
    .locator('input')
    .and(page.getByLabel(/ignore.*mile|initial.*ignore|skip.*initial|ignore start/i))
    .first();
}

function getCustomWindowInput(page) {
  return page
    .locator('input')
    .and(page.getByLabel(/custom.*window|overlap window|window.*mile/i))
    .first();
}

async function ensureOverlapEnabled(page) {
  const toggle = page.getByRole('checkbox', { name: /overlap/i }).first();
  if (await toggle.count()) {
    if (!(await toggle.isChecked())) {
      await toggle.check({ force: true });
    }
  }
}

async function setIgnoreMiles(page, miles) {
  const input = getIgnoreMilesInput(page);
  await input.fill(String(miles));
  await input.dispatchEvent('input');
  await input.dispatchEvent('change');
}

async function selectOverlapWindow(page, miles) {
  const btn = page
    .getByRole('button', { name: new RegExp(`^\\s*${miles}\\s*(mi|miles)?\\s*$`, 'i') })
    .first();
  await expect(btn).toBeVisible();
  await btn.click();
}

function cardOverlapBadge(card) {
  return card.locator('[class*="overlap" i], [data-overlap]').filter({ hasText: /overlap|share/i });
}

/* ════════════════════════════════════════════════════════════════════
   RF6 — Configurable Overlap UI Controls
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF6 — Configurable Overlap UI Controls', () => {
  test('T1-RF6-01 @tier1 @m2 Overlap controls present in Route Finder UI with defaults', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);

    await expect(page.getByText(/overlap/i).first()).toBeVisible();
    const ignoreInput = getIgnoreMilesInput(page);
    await expect(ignoreInput).toBeVisible();
    await expect(ignoreInput).toHaveValue('2');

    await expect(page.getByRole('button', { name: /^\s*5\s*(mi|miles)?\s*$/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^\s*15\s*(mi|miles)?\s*$/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^\s*20\s*(mi|miles)?\s*$/i }).first()).toBeVisible();
    errors.assertClean();
  });

  test('T1-RF6-02 @tier1 @m2 Preset overlap window buttons (5, 15, 20 mi)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 10mi,27.95,100,,11 Jan,NO,15,1.9,2 h 20 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 18mi,29.95,100,,12 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-18mi.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 22mi,31.96,100,,14 Jan,NO,15,2.1,2 h 40 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-22mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await setIgnoreMiles(page, 2);

    const c10 = routeCard(page, 'Corridor 10mi');
    const c18 = routeCard(page, 'Corridor 18mi');
    const c22 = routeCard(page, 'Corridor 22mi');

    await selectOverlapWindow(page, 5);
    await expect(cardOverlapBadge(c10).first()).toBeVisible();
    await expect(cardOverlapBadge(c18).first()).toBeVisible();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();

    await selectOverlapWindow(page, 15);
    await expect(cardOverlapBadge(c10)).toHaveCount(0);
    await expect(cardOverlapBadge(c18).first()).toBeVisible();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();

    await selectOverlapWindow(page, 20);
    await expect(cardOverlapBadge(c10)).toHaveCount(0);
    await expect(cardOverlapBadge(c18)).toHaveCount(0);
    await expect(cardOverlapBadge(c22).first()).toBeVisible();
    errors.assertClean();
  });

  test('T1-RF6-03 @tier1 @m2 Custom numeric overlap window input', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor Ten,27.95,100,,12 Jan,NO,15,1.9,2 h 20 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const custom = getCustomWindowInput(page);
    await custom.fill('10');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');

    const baseCard = routeCard(page, 'Corridor Base');
    await expect(cardOverlapBadge(baseCard).first()).toBeVisible();

    await custom.fill('12');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');
    await expect(cardOverlapBadge(baseCard)).toHaveCount(0);
    errors.assertClean();
  });

  test('T1-RF6-04 @tier1 @m2 Configurable initial ignore distance (ignoreMiles)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor Five,24.97,100,,12 Jan,NO,15,1.7,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-5mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    const baseCard = routeCard(page, 'Corridor Base');
    await expect(cardOverlapBadge(baseCard).first()).toBeVisible();

    // Increasing ignoreMiles from 2 -> 4 leaves only 3.0 shared miles (< 5 mi window)
    await setIgnoreMiles(page, 4);
    await expect(getIgnoreMilesInput(page)).toHaveValue('4');
    await expect(cardOverlapBadge(baseCard)).toHaveCount(0);
    errors.assertClean();
  });

  test('T1-RF6-05 @tier1 @m2 Overlap settings persist across reload / reset cleanly', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 10mi,27.95,100,,12 Jan,NO,15,1.9,2 h 20 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const baseCard = routeCard(page, 'Corridor Base');
    await expect(cardOverlapBadge(baseCard).first()).toBeVisible();

    await setIgnoreMiles(page, 3);
    await selectOverlapWindow(page, 15);
    await expect(cardOverlapBadge(baseCard)).toHaveCount(0);

    await page.reload();
    await waitForCards(page);

    await expect(getIgnoreMilesInput(page)).toHaveValue('3');
    // 10.1 mi overlap remains unflagged because windowMiles=15 persisted across reload
    await expect(cardOverlapBadge(baseCard)).toHaveCount(0);

    await page.getByRole('button', { name: /reset all filters/i }).click();
    await expect(getIgnoreMilesInput(page)).toHaveValue('2');
    // Resetting restores default windowMiles=5 so 10.1 mi overlap is flagged again
    await expect(cardOverlapBadge(baseCard).first()).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF6-01 @tier2 @m2 ignoreMiles = 0 boundary', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Rollout A,20.0,100,,10 Jan,NO,15,1.3,2 h,NW,,Club,52.3063,-0.0004,/gpx/synth-rollout-a.gpx,,,',
      'Cambridge Core,Road,YES,Rollout B,20.0,100,,11 Jan,NO,15,1.3,2 h,NE,,Club,52.3063,-0.0004,/gpx/synth-rollout-b.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const custom = getCustomWindowInput(page);
    await custom.fill('1.5');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');

    // At ignoreMiles=2, 1.8 mi rollout is clean
    const cardA = routeCard(page, 'Rollout A');
    await expect(cardOverlapBadge(cardA)).toHaveCount(0);

    // At ignoreMiles=0, 1.8 mi rollout exceeds 1.5 mi window
    await setIgnoreMiles(page, 0);
    await expect(cardOverlapBadge(cardA).first()).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF6-02 @tier2 @m2 ignoreMiles > routeLength boundary', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Johnsons 27,27.02,126,,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
      'Cambridge Core,Road,YES,Johnsons 43,42.97,144,,3 Feb,NO,16.0,2.69,3 h,N,,Club,52.30625,-0.00047,/gpx/COURSE_270755289-JohnsonsFarm(43).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    await setIgnoreMiles(page, 100);
    await expect(cardOverlapBadge(page.locator('article.route-card').first())).toHaveCount(0);
    await expect(cardOverlapBadge(page.locator('article.route-card').nth(1))).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF6-03 @tier2 @m2 Negative / NaN / empty ignoreMiles or windowMiles input', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const ignoreInput = getIgnoreMilesInput(page);
    const windowInput = getCustomWindowInput(page);

    for (const raw of ['-5', '', 'NaN']) {
      await ignoreInput.evaluate((el, val) => {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, raw);
      const val = Number(await ignoreInput.inputValue());
      expect(Number.isNaN(val)).toBe(false);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(await page.locator('#routesGrid').textContent()).not.toContain('NaN');
    }

    for (const raw of ['-5', '', 'NaN']) {
      await windowInput.evaluate((el, val) => {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, raw);
      const rawAfter = await windowInput.inputValue();
      if (rawAfter !== '') {
        const wVal = Number(rawAfter);
        expect(Number.isNaN(wVal)).toBe(false);
        expect(wVal).toBeGreaterThanOrEqual(0);
      }
      expect(await page.locator('#routesGrid').textContent()).not.toContain('NaN');
    }

    errors.assertClean();
  });

  test('T2-RF6-04 @tier2 @m2 Very small custom windowMiles (1 mi) vs large (200 mi)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Roastery 45,44.88,328,,22 Dec,NO,15.5,2.9,3 h 25 min,SE,,Club,52.30627,-0.00041,/gpx/COURSE_253592722_TheRoastery(45-C).gpx,,,',
      'Cambridge Core,Road,YES,Roastery 47,46.93,324,,15 Feb,NO,14.5,3.24,3 h 55 min,S,,Club,52.30627,-0.001,/gpx/COURSE_253630128-TheRoastery(47).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const custom = getCustomWindowInput(page);
    await custom.fill('1');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');
    const r45 = routeCard(page, 'Roastery 45');
    await expect(cardOverlapBadge(r45).first()).toBeVisible();

    await custom.fill('200');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');
    await expect(cardOverlapBadge(r45)).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF6-05 @tier2 @m2 Missing / failed gpx-tracks-index.json (HTTP 404)', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page, { tracksIndexStatus: 404 });

    await page.goto(appUrl());
    await waitForCards(page);

    await expect(page.locator('article.route-card')).toHaveCount(6);
    expect(errors.pageErrors).toHaveLength(0);
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF7 — Overlap Detection Warnings & Web-UI-Only Display
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF7 — Overlap Detection Warnings & Web-UI-Only Display', () => {
  test('T1-RF7-01 @tier1 @m2 Routes sharing corridor past ignoreMiles are flagged', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Roastery 45,44.88,328,,22 Dec,NO,15.5,2.9,3 h 25 min,SE,,Club,52.30627,-0.00041,/gpx/COURSE_253592722_TheRoastery(45-C).gpx,,,',
      'Cambridge Core,Road,YES,Roastery 47,46.93,324,,15 Feb,NO,14.5,3.24,3 h 55 min,S,,Club,52.30627,-0.001,/gpx/COURSE_253630128-TheRoastery(47).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    const card45 = routeCard(page, 'Roastery 45');
    const card47 = routeCard(page, 'Roastery 47');
    await expect(cardOverlapBadge(card45).first()).toContainText(/Roastery 47/i);
    await expect(cardOverlapBadge(card45).first()).toContainText(/mi/i);
    await expect(cardOverlapBadge(card47).first()).toContainText(/Roastery 45/i);
    errors.assertClean();
  });

  test('T1-RF7-02 @tier1 @m2 Initial rollout <= ignoreMiles is NOT flagged', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Rollout A,20.0,100,,10 Jan,NO,15,1.3,2 h,NW,,Club,52.3063,-0.0004,/gpx/synth-rollout-a.gpx,,,',
      'Cambridge Core,Road,YES,Rollout B,20.0,100,,11 Jan,NO,15,1.3,2 h,NE,,Club,52.3063,-0.0004,/gpx/synth-rollout-b.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await setIgnoreMiles(page, 2);
    await selectOverlapWindow(page, 5);

    await expect(cardOverlapBadge(page.locator('article.route-card').nth(0))).toHaveCount(0);
    await expect(cardOverlapBadge(page.locator('article.route-card').nth(1))).toHaveCount(0);
    errors.assertClean();
  });

  test('T1-RF7-03 @tier1 @m2 Window threshold filtering (5 vs 15 vs 20 mi)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 10mi,27.95,100,,11 Jan,NO,15,1.9,2 h 20 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 18mi,29.95,100,,12 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-18mi.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 22mi,31.96,100,,14 Jan,NO,15,2.1,2 h 40 min,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-22mi.gpx,,,',
      'Cambridge Core,Gravel,YES,Rampton Clean 15,15.36,108,,5 Jan,NO,13.0,1.18,1 h 50 min,E,,Club,52.28717,0.04195,/gpx/COURSE_425987558_RamptonHistonGravel(15).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await setIgnoreMiles(page, 2);

    const c10 = routeCard(page, 'Corridor 10mi');
    const c18 = routeCard(page, 'Corridor 18mi');
    const c22 = routeCard(page, 'Corridor 22mi');
    const clean = routeCard(page, 'Rampton Clean 15');

    await selectOverlapWindow(page, 5);
    await expect(cardOverlapBadge(c10).first()).toBeVisible();
    await expect(cardOverlapBadge(c18).first()).toBeVisible();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();
    await expect(cardOverlapBadge(clean)).toHaveCount(0);

    await selectOverlapWindow(page, 15);
    await expect(cardOverlapBadge(c10)).toHaveCount(0);
    await expect(cardOverlapBadge(c18).first()).toBeVisible();
    await expect(cardOverlapBadge(c22).first()).toBeVisible();
    await expect(cardOverlapBadge(clean)).toHaveCount(0);

    await selectOverlapWindow(page, 20);
    await expect(cardOverlapBadge(c10)).toHaveCount(0);
    await expect(cardOverlapBadge(c18)).toHaveCount(0);
    await expect(cardOverlapBadge(c22).first()).toBeVisible();
    await expect(cardOverlapBadge(clean)).toHaveCount(0);
    errors.assertClean();
  });

  test('T1-RF7-04 @tier1 @m2 Overlap detail / partner inspection on card', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor 18mi,29.95,100,,12 Jan,NO,15,2,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-18mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 15);

    const baseCard = routeCard(page, 'Corridor Base');
    const badge = cardOverlapBadge(baseCard).first();
    await expect(badge).toContainText('Corridor 18mi');
    await expect(badge).toContainText(/\b1[78](\.\d)?\s*mi/i);
    errors.assertClean();
  });

  test('T1-RF7-05 @tier1 @m2 Overlap filter / highlight in Route Finder', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Johnsons 27,27.02,126,,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
      'Cambridge Core,Road,YES,Johnsons 43,42.97,144,,3 Feb,NO,16.0,2.69,3 h,N,,Club,52.30625,-0.00047,/gpx/COURSE_270755289-JohnsonsFarm(43).gpx,,,',
      'Cambridge Core,Gravel,YES,Rampton Clean 15,15.36,108,,5 Jan,NO,13.0,1.18,1 h 50 min,E,,Club,52.28717,0.04195,/gpx/COURSE_425987558_RamptonHistonGravel(15).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    const j27 = routeCard(page, 'Johnsons 27');
    const j43 = routeCard(page, 'Johnsons 43');
    const rampton = routeCard(page, 'Rampton Clean 15');

    await expect(cardOverlapBadge(j27).first()).toBeVisible();
    await expect(cardOverlapBadge(j43).first()).toBeVisible();
    await expect(cardOverlapBadge(rampton)).toHaveCount(0);

    const overlapOnlyFilter = page
      .getByLabel(/overlapping only|only overlapping|show.*overlap.*only|filter.*overlap/i)
      .first();
    await expect(overlapOnlyFilter).toBeVisible();
    await overlapOnlyFilter.check({ force: true });

    await expect(page.locator('article.route-card')).toHaveCount(2);
    await expect(
      page.locator('article.route-card .route-name').filter({ hasText: 'Rampton Clean 15' })
    ).toHaveCount(0);
    await expect(cardOverlapBadge(j27).first()).toBeVisible();
    await expect(cardOverlapBadge(j43).first()).toBeVisible();

    await overlapOnlyFilter.uncheck({ force: true });
    await expect(page.locator('article.route-card')).toHaveCount(3);

    await page.getByRole('tab', { name: /map/i }).click();
    await expect(page.locator('#masterMapPanel')).toBeVisible();
    await expect(page.locator('#masterMap .leaflet-interactive').first()).toBeVisible();
    errors.assertClean();
  });

  test('T1-RF7-06 @tier1 @m2 @m4 Web-UI-only guarantee: zero overlap checks in upload/PR flow', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles(gpxFixturePath('COURSE_417699358_JohnsonsOldHurst(27).gpx'));

    await expect(page.getByLabel(/route name/i)).toHaveValue(/Johnson/i);
    const typeSelect = page.getByLabel(/route type|^type$/i).first();
    if (await typeSelect.count()) {
      await typeSelect.selectOption('Road');
    }

    const bodyText = await page.locator('main').textContent();
    expect(bodyText.toLowerCase()).not.toContain('overlap warning');
    expect(bodyText.toLowerCase()).not.toContain('shares corridor');

    const submitBtn = page.getByRole('button', { name: /preview|dry.?run|submit|create pr/i }).first();
    await submitBtn.click();
    await expect(page.locator('main')).toContainText(/public\/gpx\//i);
    errors.assertClean();
  });

  test('T2-RF7-01 @tier2 @m2 Single-route catalog (no partners to overlap)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Solo Route 27,27.02,126,,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const card = page.locator('article.route-card').first();
    await expect(cardOverlapBadge(card)).toHaveCount(0);
    await expect(card).not.toContainText(/overlaps with solo route 27/i);
    errors.assertClean();
  });

  test('T2-RF7-02 @tier2 @m2 Routes without matching GPX entry in index', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Unindexed Legacy Route,30,100,,10 Jan,NO,15,2,2 h 30 min,N,,Club,52.3063,-0.0004,,,,',
      'Cambridge Core,Road,YES,Johnsons 27,27.02,126,,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,/gpx/COURSE_417699358_JohnsonsOldHurst(27).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);

    const legacyCard = routeCard(page, 'Unindexed Legacy Route');
    await expect(legacyCard).toBeVisible();
    await expect(cardOverlapBadge(legacyCard)).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF7-03 @tier2 @m2 Boundary equality: shared miles === windowMiles', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Corridor Base,29.98,100,,10 Jan,NO,15,2,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,Corridor Exact 5,24.97,100,,12 Jan,NO,15,1.7,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-5mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await setIgnoreMiles(page, 2);

    const baseCard = routeCard(page, 'Corridor Base');
    const custom = getCustomWindowInput(page);

    await custom.fill('5');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');
    await expect(cardOverlapBadge(baseCard).first()).toBeVisible();

    await custom.fill('5.2');
    await custom.dispatchEvent('input');
    await custom.dispatchEvent('change');
    await expect(cardOverlapBadge(baseCard)).toHaveCount(0);
    errors.assertClean();
  });

  test('T2-RF7-04 @tier2 @m2 Route name matching via basename vs Garmin ID fallback', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      // No matching GPX basename in gpx_url -> must resolve via Garmin ID 417699358 fallback
      'Cambridge Core,Road,YES,Johnsons Legacy URL,27.02,126,https://connect.garmin.com/modern/course/417699358,10 Jan,NO,15.5,1.74,2 h,NW,,Club,52.30632,-0.00053,,,,',
      // No Garmin link -> must resolve via gpx_url basename COURSE_270755289-JohnsonsFarm(43).gpx
      'Cambridge Core,Road,YES,Johnsons Farm 43,42.97,144,,3 Feb,NO,16.0,2.69,3 h,N,,Club,52.30625,-0.00047,gpx/COURSE_270755289-JohnsonsFarm(43).gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    const legacyCard = routeCard(page, 'Johnsons Legacy URL');
    const farmCard = routeCard(page, 'Johnsons Farm 43');
    await expect(cardOverlapBadge(legacyCard).first()).toContainText(/Johnsons Farm 43/i);
    await expect(cardOverlapBadge(farmCard).first()).toContainText(/Johnsons Legacy URL/i);
    errors.assertClean();
  });

  test('T2-RF7-05 @tier2 @m2 XSS in overlapping partner route name', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const csv = [
      CSV_HEADER,
      'Cambridge Core,Road,YES,Clean Route,29.98,100,,10 Jan,NO,15,2,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-base.gpx,,,',
      'Cambridge Core,Road,YES,"<img src=x onerror=""window.__overlapXss=1"">Evil Partner",27.95,100,,12 Jan,NO,15,1.9,2 h,N,,Club,52.3063,-0.0004,/gpx/synth-corridor-10mi.gpx,,,',
    ].join('\n');

    await installNetworkStubs(page, { routesCsv: csv });
    await page.goto(appUrl());
    await waitForCards(page);
    await ensureOverlapEnabled(page);
    await selectOverlapWindow(page, 5);

    const cleanCard = routeCard(page, 'Clean Route');
    await expect(cardOverlapBadge(cleanCard).first()).toContainText('Evil Partner');
    const xss = await page.evaluate(() => window.__overlapXss);
    expect(xss).toBeUndefined();
    errors.assertClean();
  });
});
