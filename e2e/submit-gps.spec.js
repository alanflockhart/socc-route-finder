import { test, expect } from '@playwright/test';
import {
  installNetworkStubs,
  attachErrorCollectors,
  appUrl,
  gpxFixturePath,
} from './helpers/network-stubs.js';

async function uploadSubmitGpx(page, filename) {
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles(gpxFixturePath(filename));
}

function getStartLat(page) {
  return page.getByLabel(/start lat/i).first();
}
function getStartLon(page) {
  return page.getByLabel(/start lon|start lng/i).first();
}
function getEndLat(page) {
  return page.getByLabel(/end lat/i).first();
}
function getEndLon(page) {
  return page.getByLabel(/end lon|end lng/i).first();
}
function getSmartPasteInput(page) {
  return page.getByLabel(/paste.*coord|coordinate.*url|smart.*coord|quick.*paste/i).first();
}
function getMapPicker(page) {
  return page.locator('.leaflet-container').first();
}

async function expectCoordInMainOrInputs(page, coordPattern) {
  const re =
    coordPattern instanceof RegExp
      ? coordPattern
      : new RegExp(String(coordPattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  await expect
    .poll(async () =>
      page.locator('main').evaluate(
        (mainEl, { source, flags }) => {
          const regex = new RegExp(source, flags);
          if (regex.test(mainEl.textContent || '')) return true;
          const coordInputs = mainEl.querySelectorAll(
            'input[id*="lat" i], input[id*="lon" i], input[id*="lng" i], input[name*="lat" i], input[name*="lon" i], input[name*="lng" i], input[aria-label*="lat" i], input[aria-label*="lon" i], input[aria-label*="lng" i]'
          );
          return Array.from(coordInputs).some((el) => regex.test(el.value || ''));
        },
        { source: re.source, flags: re.flags }
      )
    )
    .toBe(true);
}

async function readCoordSnapshot(page) {
  return page.locator('main').evaluate((mainEl) => {
    const coordInputs = Array.from(
      mainEl.querySelectorAll(
        'input[id*="lat" i], input[id*="lon" i], input[id*="lng" i], input[name*="lat" i], input[name*="lon" i], input[name*="lng" i], input[aria-label*="lat" i], input[aria-label*="lon" i], input[aria-label*="lng" i]'
      )
    ).map((el) => `${el.id || el.name}:${el.value}`);
    const coords = (mainEl.textContent || '').match(/-?\d+\.\d{3,}/g) || [];
    return JSON.stringify({ coordInputs, coords });
  });
}

/* ════════════════════════════════════════════════════════════════════
   RF8 — GPX Auto-Extraction & Coordinate Parser
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF8 — GPX Auto-Extraction & Coordinate Parser', () => {
  test('T1-RF8-01 @tier1 @m3 @m4 Auto-extract start/end coordinates from GPX', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(getStartLat(page)).toHaveValue(/^52\.3063/);
    await expect(getStartLon(page)).toHaveValue(/^-0\.0005/);
    await expect(getEndLat(page)).toHaveValue(/^52\.306/);
    await expect(getEndLon(page)).toHaveValue(/^-0\.001/);
    errors.assertClean();
  });

  test('T1-RF8-02 @tier1 @m3 @m4 Auto-extract route name, distance, ascent & compass direction', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await expect(page.getByLabel(/route name/i).first()).toHaveValue(/Johnson's Old Hurst/i);
    const distVal = Number(await page.getByLabel(/distance/i).first().inputValue());
    expect(distVal).toBeGreaterThan(26.5);
    expect(distVal).toBeLessThan(27.5);

    const ascVal = Number(await page.getByLabel(/ascent/i).first().inputValue());
    expect(ascVal).toBeGreaterThan(100);
    expect(ascVal).toBeLessThan(150);

    const dirVal = await page.getByLabel(/direction/i).first().inputValue();
    expect(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']).toContain(dirVal);
    errors.assertClean();
  });

  test('T1-RF8-03 @tier1 @m3 @m4 Auto-extract embedded <wpt> cafes/waypoints', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_253592722_TheRoastery(45-C).gpx');

    await expect(page.locator('main')).toContainText('The Roastery');
    await expect(page.locator('main')).toContainText('The Swan');
    await expect(page.locator('main')).toContainText('52.0987');
    errors.assertClean();
  });

  test('T1-RF8-04 @tier1 @m3 @m4 Smart paste "lat, lon" and space-separated "lat lon"', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    const pasteInput = getSmartPasteInput(page);

    await pasteInput.fill('52.37826, -0.09073');
    await pasteInput.dispatchEvent('input');
    await pasteInput.dispatchEvent('change');
    const parseBtn = page.getByRole('button', { name: /apply|parse|extract/i }).first();
    if (await parseBtn.count()) await parseBtn.click();

    await expectCoordInMainOrInputs(page, '52.37826');
    await expectCoordInMainOrInputs(page, '-0.09073');

    await pasteInput.fill('52.21746 0.01047');
    await pasteInput.dispatchEvent('input');
    await pasteInput.dispatchEvent('change');
    if (await parseBtn.count()) await parseBtn.click();

    await expectCoordInMainOrInputs(page, '52.21746');
    await expectCoordInMainOrInputs(page, '0.01047');
    errors.assertClean();
  });

  test('T1-RF8-05 @tier1 @m3 @m4 Smart paste Google Maps URLs (@lat,lon and ?q=lat,lon)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    const pasteInput = getSmartPasteInput(page);
    const parseBtn = page.getByRole('button', { name: /apply|parse|extract/i }).first();

    await pasteInput.fill('https://www.google.com/maps/place/Ely/@52.3981,0.2642,15z');
    await pasteInput.dispatchEvent('input');
    await pasteInput.dispatchEvent('change');
    if (await parseBtn.count()) await parseBtn.click();
    await expectCoordInMainOrInputs(page, '52.3981');
    await expectCoordInMainOrInputs(page, '0.2642');

    await pasteInput.fill('https://maps.google.com/?q=52.2174,0.0105');
    await pasteInput.dispatchEvent('input');
    await pasteInput.dispatchEvent('change');
    if (await parseBtn.count()) await parseBtn.click();
    await expectCoordInMainOrInputs(page, '52.2174');
    await expectCoordInMainOrInputs(page, '0.0105');
    errors.assertClean();
  });

  test('T2-RF8-01 @tier2 @m3 @m4 Malformed XML / empty-track GPX rejected on upload form', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'malformed.gpx');
    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    await expect(getStartLat(page)).toHaveValue('');

    await uploadSubmitGpx(page, 'empty-track.gpx');
    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    await expect(getStartLat(page)).toHaveValue('');
    errors.assertClean();
  });

  test('T2-RF8-02 @tier2 @m3 @m4 GPX using <rte><rtept> instead of <trk><trkpt>', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'rtept-only.gpx');

    await expect(getStartLat(page)).toHaveValue(/^52\.3063/);
    await expect(page.getByLabel(/route name/i).first()).toHaveValue(/Route Points Only/i);
    const distVal = Number(await page.getByLabel(/distance/i).first().inputValue());
    expect(distVal).toBeGreaterThan(4.5);
    expect(distVal).toBeLessThan(5.5);
    errors.assertClean();
  });

  test('T2-RF8-03 @tier2 @m3 @m4 GPX with invalid / out-of-range coordinates (lat=95, lon=200)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'invalid-coords.gpx');

    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF8-04 @tier2 @m3 @m4 Invalid smart-paste strings ("hello", "95.0, -200.0", "")', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');
    const origStartLat = await getStartLat(page).inputValue();

    const pasteInput = getSmartPasteInput(page);
    const parseBtn = page.getByRole('button', { name: /apply|parse|extract/i }).first();

    for (const bad of ['hello', '95.0, -200.0', '']) {
      await pasteInput.fill(bad);
      await pasteInput.dispatchEvent('input');
      await pasteInput.dispatchEvent('change');
      if (await parseBtn.count()) await parseBtn.click();
      await expect(getStartLat(page)).toHaveValue(origStartLat);
      expect(await getStartLat(page).inputValue()).not.toContain('NaN');
    }
    errors.assertClean();
  });

  test('T2-RF8-05 @tier2 @m3 @m4 GPX with zero <wpt> tags and <2 mi short track', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');

    await expect(getStartLat(page)).toHaveValue(/^52\.3063/);
    await expect(page.locator('main')).toContainText(/no waypoints|click.*map|add.*cafe/i);
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF9 — Interactive Map Cafe/Waypoint Picker & Instructions
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF9 — Interactive Map Cafe/Waypoint Picker & Instructions', () => {
  test('T1-RF9-01 @tier1 @m3 @m4 Click on interactive Leaflet map places picker marker', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    const map = getMapPicker(page);
    await expect(map).toBeVisible();
    await map.click({ position: { x: 120, y: 100 } });

    await expect(map.locator('.leaflet-marker-icon').first()).toBeVisible();
    await expectCoordInMainOrInputs(page, /52\.\d{3,}/);
    errors.assertClean();
  });

  test('T1-RF9-02 @tier1 @m3 @m4 Pick and add a Cafe / Waypoint via map', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');

    const cafeModeBtn = page.getByRole('button', { name: /cafe|waypoint/i }).first();
    if (await cafeModeBtn.count()) await cafeModeBtn.click();

    await getMapPicker(page).click({ position: { x: 140, y: 120 } });

    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await cafeNameInput.fill('Riverside Cafe');

    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();
    await expect(page.locator('main')).toContainText('Riverside Cafe');
    errors.assertClean();
  });

  test('T1-RF9-03 @tier1 @m3 @m4 "Set as Start" / "Set as End" overrides coordinates from map', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');
    const initialStartLat = await getStartLat(page).inputValue();

    const setStartBtn = page.getByRole('button', { name: /set as start|pick start/i }).first();
    await setStartBtn.click();
    await getMapPicker(page).click({ position: { x: 80, y: 70 } });
    if (await setStartBtn.count()) {
      // Support both mode-first and pick-then-apply UX
      const afterModeClick = await getStartLat(page).inputValue();
      if (afterModeClick === initialStartLat) {
        await setStartBtn.click();
      }
    }

    await expect(getStartLat(page)).not.toHaveValue(initialStartLat);

    const setEndBtn = page.getByRole('button', { name: /set as end|pick end/i }).first();
    const initialEndLat = await getEndLat(page).inputValue();
    await setEndBtn.click();
    await getMapPicker(page).click({ position: { x: 190, y: 160 } });
    if ((await getEndLat(page).inputValue()) === initialEndLat) {
      await setEndBtn.click();
    }
    await expect(getEndLat(page)).not.toHaveValue(initialEndLat);
    errors.assertClean();
  });

  test('T1-RF9-04 @tier1 @m3 @m4 Draggable pin updates coordinates & remove/edit cafe', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');

    const map = getMapPicker(page);
    await map.click({ position: { x: 120, y: 120 } });

    const draggablePin = map.locator('.leaflet-marker-draggable').first();
    await expect(draggablePin).toBeVisible();
    const beforeDrag = await readCoordSnapshot(page);

    const box = await draggablePin.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 50, box.y + 40, { steps: 5 });
    await page.mouse.up();

    await expect.poll(() => readCoordSnapshot(page)).not.toBe(beforeDrag);

    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await cafeNameInput.fill('Editable Stop');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();
    await expect(page.locator('main')).toContainText('Editable Stop');

    const editBtn = page.getByRole('button', { name: /edit/i }).first();
    await expect(editBtn).toBeVisible();
    await editBtn.click();
    await cafeNameInput.fill('Edited Stop');
    await map.click({ position: { x: 160, y: 150 } });
    await page
      .getByRole('button', { name: /save.*stop|update.*stop|save.*cafe|update.*cafe|add.*cafe|add.*waypoint/i })
      .first()
      .click();
    await expect(page.locator('main')).toContainText('Edited Stop');
    await expect(page.locator('main')).not.toContainText('Editable Stop');

    await page.getByRole('button', { name: /remove|delete/i }).first().click();
    await expect(page.locator('main')).not.toContainText('Edited Stop');
    errors.assertClean();
  });

  test('T1-RF9-05 @tier1 @m3 @m4 Step-by-step coordinate lookup instructions accordion', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    const guideTrigger = page
      .locator('summary, button')
      .filter({ hasText: /find.*coord|lookup|get coordinates|coordinate guide/i })
      .first();
    await guideTrigger.click();

    const mainText = await page.locator('main').textContent();
    expect(mainText).toMatch(/Google Maps/i);
    expect(mainText).toMatch(/Garmin Connect/i);
    expect(mainText).toMatch(/RideWithGPS/i);
    expect(mainText).toMatch(/Komoot/i);
    expect(mainText).toMatch(/OpenStreetMap/i);
    errors.assertClean();
  });

  test('T2-RF9-01 @tier2 @m3 @m4 Manual coordinate entry with out-of-range lat/lon', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');

    await getStartLat(page).fill('99');
    await getStartLon(page).fill('0');
    await page.getByRole('button', { name: /preview|dry.?run|submit|create pr/i }).first().click();

    const invalidCount = await page.locator(':invalid, [role="alert"], .error-msg, .field-error').count();
    expect(invalidCount).toBeGreaterThan(0);
    errors.assertClean();
  });

  test('T2-RF9-02 @tier2 @m3 @m4 Cafe added with XSS name (<img src=x onerror=...>)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');
    await getMapPicker(page).click({ position: { x: 120, y: 120 } });

    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await cafeNameInput.fill('<img src=x onerror="window.__cafeXss=1">Tea Barn');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();

    await expect(page.locator('main')).toContainText('Tea Barn');
    const xss = await page.evaluate(() => window.__cafeXss);
    expect(xss).toBeUndefined();
    errors.assertClean();
  });

  test('T2-RF9-03 @tier2 @m3 @m4 Adding cafe without selecting a map location first', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');

    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await cafeNameInput.fill('Unplaced Cafe');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();

    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF9-04 @tier2 @m3 @m4 Multiple cafes/waypoints on same route (3+ stops)', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_253592722_TheRoastery(45-C).gpx');

    await getMapPicker(page).click({ position: { x: 120, y: 120 } });
    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await cafeNameInput.fill('Third Stop Bakery');
    await page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first().click();

    await expect(page.locator('main')).toContainText('The Roastery');
    await expect(page.locator('main')).toContainText('The Swan');
    await expect(page.locator('main')).toContainText('Third Stop Bakery');

    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBeGreaterThan(0);
    const serialized = JSON.stringify(stubs.getSubmittedPayloads()[0]);
    expect(serialized).toContain('Third Stop Bakery');
    errors.assertClean();
  });

  test('T2-RF9-05 @tier2 @m3 @m4 Coordinate precision rounding & copy feedback', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (txt) => {
            window.__copiedCoords = txt;
          },
        },
      });
    });
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');
    await getMapPicker(page).click({ position: { x: 120, y: 120 } });

    const copyBtn = page.getByRole('button', { name: /copy.*coord|copied/i }).first();
    await copyBtn.click();
    await expect(copyBtn).toContainText(/copied/i);
    const copied = await page.evaluate(() => window.__copiedCoords);
    expect(copied).toMatch(/-?\d+\.\d{4,6},\s*-?\d+\.\d{4,6}/);
    errors.assertClean();
  });
});

/* ════════════════════════════════════════════════════════════════════
   RF10 — Non-Technical GPX Upload & PR Approval Workflow
   ════════════════════════════════════════════════════════════════════ */
test.describe('RF10 — Non-Technical GPX Upload & PR Approval Workflow', () => {
  test('T1-RF10-01 @tier1 @m4 Navigation between Route Finder, Analyser & Submit Route', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl());
    const navLink = page.getByRole('navigation').getByRole('link', { name: /submit.*route/i });
    await expect(navLink).toBeVisible();
    await navLink.click();

    await expect(page).toHaveURL(/submit-route\.html/);
    await expect(page.getByRole('navigation').getByRole('link', { name: /route finder/i })).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: /route analyser/i })).toBeVisible();
    errors.assertClean();
  });

  test('T1-RF10-02 @tier1 @m4 Non-technical upload without manual gpx_url entry', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await page.getByLabel(/route name/i).first().fill('Old Hurst Classic');
    const typeSel = page.getByLabel(/route type|^type$/i).first();
    if (await typeSel.count()) await typeSel.selectOption('Road');
    await page.getByLabel(/direction/i).first().selectOption('NW');

    await page.getByRole('button', { name: /preview|dry.?run/i }).first().click();
    await expect(page.locator('main')).toContainText(/public\/gpx\/.*\.gpx/i);
    await expect(page.locator('main')).toContainText(/gpx\//i);
    errors.assertClean();
  });

  test('T1-RF10-03 @tier1 @m4 normaliseGpxUrl() compatibility of generated gpx_url', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');
    await page.getByRole('button', { name: /preview|dry.?run/i }).first().click();

    const mainText = await page.locator('main').textContent();
    expect(mainText).toMatch(
      /(?:https?:\/\/[^\s]+\/socc-route-finder\/gpx\/|\/socc-route-finder\/gpx\/|(?<!public\/)(?<![A-Za-z0-9_-])gpx\/)[A-Za-z0-9_()-]+\.gpx/
    );
    errors.assertClean();
  });

  test('T1-RF10-04 @tier1 @m4 Dry-run / PR preview displays exact repository & Sheet artifacts', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');
    await page.getByRole('button', { name: /preview|dry.?run/i }).first().click();

    const main = page.locator('main');
    await expect(main).toContainText(/public\/gpx\/.*\.gpx/i);
    await expect(main).toContainText(/submissions\/.*\.json/i);
    await expect(main).toContainText(/Johnson's Old Hurst/i);
    errors.assertClean();
  });

  test('T1-RF10-05 @tier1 @m4 Local-dev / mocked PR submission succeeds end-to-end', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBeGreaterThan(0);

    const payload = stubs.getSubmittedPayloads()[0];
    expect(payload).toBeTruthy();
    expect(typeof payload).toBe('object');
    const filename = payload.filename || payload.gpxFilename || '';
    expect(filename).toMatch(/\.gpx$/);
    const gpxBody = payload.gpxContent || payload.gpxText || payload.gpx || '';
    expect(gpxBody).toContain('<gpx');
    expect(gpxBody).toContain('<trkpt');
    expect(JSON.stringify(payload)).toContain("Johnson's Old Hurst");

    const prLink = page.getByRole('link', { name: /pull\/999|view pr|pull request/i }).first();
    await expect(prLink).toBeVisible();
    await expect(prLink).toHaveAttribute('target', '_blank');
    await expect(prLink).toHaveAttribute('rel', /noopener/);
    await expect(page.locator('main')).toContainText(/public\/gpx\//i);
    errors.assertClean();
  });

  test('T1-RF10-06 @tier1 @m4 Non-technical guidance & post-merge sync instructions visible', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await expect(page.locator('main')).toContainText(/pull request|approval|review/i);
    errors.assertClean();
  });

  test('T2-RF10-01 @tier2 @m4 Submit blocked when required fields missing', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();

    expect(stubs.getSubmittedPayloads()).toHaveLength(0);
    const errorCount = await page.locator(':invalid, [role="alert"], .error-msg, .field-error').count();
    expect(errorCount).toBeGreaterThan(0);
    errors.assertClean();
  });

  test('T2-RF10-02 @tier2 @m4 Non-GPX file extension (.pdf) rejected', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'sample.pdf');

    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    await expect(page.locator('main')).toContainText(/\.gpx/i);
    errors.assertClean();
  });

  test('T2-RF10-03 @tier2 @m4 Long / special-char / XSS route name canonicalisation', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await page.getByLabel(/route name/i).first().fill('St. Ives & Over <script>alert(1)</script> — 2026!!');
    await page.getByRole('button', { name: /preview|dry.?run/i }).first().click();

    const previewText = await page.locator('main').textContent();
    expect(previewText).toMatch(/public\/gpx\/[A-Za-z0-9_()-]+\.gpx/);
    expect(previewText).not.toMatch(/public\/gpx\/[^<\n]*<script>/);
    expect(errors.dialogs).toHaveLength(0);
    errors.assertClean();
  });

  test('T2-RF10-04 @tier2 @m4 Very short (<2 mi) and zero-ascent route submission', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'flat-zero-ascent.gpx');

    await expect(page.getByLabel(/ascent/i).first()).toHaveValue('0');
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBe(1);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'short-1.2mi.gpx');
    const distVal = Number(await page.getByLabel(/distance/i).first().inputValue());
    expect(distVal).toBeGreaterThan(0.5);
    expect(distVal).toBeLessThan(2);
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBe(2);
    errors.assertClean();
  });

  test('T2-RF10-05 @tier2 @m4 Duplicate / colliding filename handling without Garmin ID', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'amp-title.gpx');
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect.poll(() => stubs.getSubmittedPayloads().length).toBe(1);

    const firstPayload = stubs.getSubmittedPayloads()[0];
    const filename1 = firstPayload.filename || firstPayload.gpxFilename || '';
    expect(filename1).toMatch(/^[A-Za-z0-9_()-]+\.gpx$/);

    const collisionCsv = [
      'Region,Type,Ridable,Route Name,Distance miles,Ascent (per Garmin),Garmin Connect Link,Last Ride,Busway Segment,Speed,Time,Time inc 30 minute coffee stop,Direction,Notes,Source,Start_lat,Start_long,gpx_url,cafe_name,cafe_hours,cafe_maps_url',
      `Cambridge Core,Road,YES,"Johnson's & Friends (45)",5.0,10,,10 Jan,NO,15,0.4,1 h,N,,Club,52.3063,-0.0004,/gpx/${filename1},,,`,
    ].join('\n');

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const stubs2 = await installNetworkStubs(page, {
      resetStorage: false,
      routesCsv: collisionCsv,
      tracksIndexOverride: {
        version: 1,
        generatedAt: '2026-12-03T00:00:00Z',
        sampleSpacingMiles: 0.1,
        routes: {
          [filename1]: {
            garminId: '',
            name: "Johnson's & Friends (45)",
            totalMiles: 5.0,
            ascentMetres: 10,
            start: [52.3063, -0.0004],
            end: [52.3425, 0.0588],
            samples: [[52.3063, -0.0004, 0]],
          },
        },
      },
    });

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'amp-title.gpx');
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();

    await expect
      .poll(async () => {
        const payloads = stubs2.getSubmittedPayloads();
        if (payloads.length >= 1) {
          const second = payloads[0];
          const filename2 = second.filename || second.gpxFilename || '';
          return filename2 !== '' && filename2 !== filename1;
        }
        const warnVisible = await page
          .locator('[role="alert"], .error-msg, .field-error, .warning-banner')
          .first()
          .isVisible();
        return warnVisible;
      })
      .toBe(true);
    const secondPayloads = stubs2.getSubmittedPayloads();
    if (secondPayloads.length >= 1) {
      const second = secondPayloads[0];
      const filename2 = second.filename || second.gpxFilename || '';
      expect(filename2).not.toBe(filename1);
    }
    errors.assertClean();
  });

  test('T2-RF10-06 @tier2 @m4 PR transport network failure (HTTP 500)', async ({ page }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installNetworkStubs(page, { submitStatus: 500 });

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');
    await page.getByLabel(/route name/i).first().fill('Preserved Route Name');

    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();
    await expect(page.locator('[role="alert"], .error-msg, .status-error').first()).toBeVisible();
    await expect(page.getByLabel(/route name/i).first()).toHaveValue('Preserved Route Name');
    expect(errors.pageErrors).toHaveLength(0);
  });

  test('T2-RF10-07 @tier2 @m4 Empty GPX file (0 bytes) rejected cleanly', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'zero-byte.gpx');

    await expect(page.locator('[role="alert"], .error-msg, .field-error').first()).toBeVisible();
    errors.assertClean();
  });

  test('T2-RF10-08 @tier2 @m4 javascript: URL in optional Garmin link / Cafe website blocked', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const stubs = await installNetworkStubs(page);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    const garminInput = page.getByLabel(/garmin/i).first();
    await garminInput.fill('javascript:alert(1)');
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();

    expect(stubs.getSubmittedPayloads()).toHaveLength(0);
    expect(errors.dialogs).toHaveLength(0);
    const invalidCount = await page.locator(':invalid, [role="alert"], .error-msg, .field-error').count();
    expect(invalidCount).toBeGreaterThan(0);

    await page.goto(appUrl('submit-route.html'));
    await uploadSubmitGpx(page, 'COURSE_417699358_JohnsonsOldHurst(27).gpx');

    await getMapPicker(page).click({ position: { x: 120, y: 120 } });
    const cafeNameInput = page.getByLabel(/cafe.*name|waypoint.*name|stop name/i).first();
    await expect(cafeNameInput).toBeVisible();
    await cafeNameInput.fill('Unsafe Cafe');

    const cafeUrlInput = page.getByLabel(/cafe.*url|cafe.*website|maps.*url|website/i).first();
    await expect(cafeUrlInput).toBeVisible();
    await cafeUrlInput.fill('javascript:alert(2)');

    const addCafeBtn = page.getByRole('button', { name: /add.*cafe|add.*waypoint|save.*stop/i }).first();
    let invalidOnAdd = 0;
    if (await addCafeBtn.count()) {
      await addCafeBtn.click();
      invalidOnAdd = await page.locator(':invalid, [role="alert"], .error-msg, .field-error').count();
    }
    await page.getByRole('button', { name: /submit.*pr|create.*pr/i }).first().click();

    await expect
      .poll(async () => {
        if (invalidOnAdd > 0) return true;
        const errCount = await page
          .locator(':invalid, [role="alert"], .error-msg, .field-error')
          .count();
        if (errCount > 0) return true;
        return stubs.getSubmittedPayloads().length > 0;
      })
      .toBe(true);

    const invalidOnSubmit = await page
      .locator(':invalid, [role="alert"], .error-msg, .field-error')
      .count();
    const serializedPayloads = JSON.stringify(stubs.getSubmittedPayloads());
    expect(errors.dialogs).toHaveLength(0);
    expect(serializedPayloads).not.toContain('javascript:');
    expect(
      invalidOnAdd > 0 ||
        invalidOnSubmit > 0 ||
        (stubs.getSubmittedPayloads().length > 0 && serializedPayloads.includes('Unsafe Cafe'))
    ).toBe(true);
    errors.assertClean();
  });
});
