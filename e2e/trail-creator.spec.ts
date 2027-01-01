import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { resolve, extname } from 'path';
import { createServer, type Server } from 'http';

/**
 * Release-gated smoke test for the Trail Creator flow: open Map Explorer → enter creator mode →
 * draw a small point-to-point route → save → assert it renders on the map.
 *
 * Per docs/engineering-guide.md, e2e covers only stable flows with no pixel-perfect assertions.
 * Map tile loading is not required: Terra Draw accepts clicks on the maplibre canvas regardless of
 * whether basemap tiles have loaded.
 */
const BROWSER_DIR = resolve('dist/trailroam-for-strava/browser');
let server: Server | null = null;
let PORT = 9881;
const MAX_PORT_ATTEMPTS = 5;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let url = req.url || '/';
    if (url.startsWith('/chrome-extension')) {
      url = url.replace(/^\/chrome-extension\/[^/]+\/app\//, '/app/');
    }
    if (url === '/') url = '/app/index.html';
    const filePath = resolve(BROWSER_DIR, url.slice(1));
    let targetPath = filePath;
    try {
      readFileSync(targetPath);
    } catch {
      targetPath = resolve(BROWSER_DIR, 'app/index.html');
    }
    try {
      const content = readFileSync(targetPath);
      const ext = extname(targetPath);
      const mime: Record<string, string> = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.map': 'application/octet-stream',
      };
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt++) {
    try {
      await new Promise<void>((resolveListen, reject) => {
        server!.listen(PORT, () => resolveListen());
        server!.once('error', reject);
      });
      break;
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === 'EADDRINUSE' && attempt < MAX_PORT_ATTEMPTS - 1) {
        PORT += 1;
        continue;
      }
      throw err;
    }
  }
});

test.afterAll(async () => {
  if (server) {
    await new Promise((resolveClose) => server!.close(resolveClose));
  }
});

test.describe('Trail Creator flow', () => {
  // Exercise real MapLibre and Terra Draw without depending on external basemap availability.
  test.beforeEach(async ({ page }) => {
    await page.route('https://api.open-meteo.com/**', route =>
      route.fulfill({ json: { elevation: new URL(route.request().url()).searchParams.get('latitude')!
        .split(',').map((_, i) => 100 + i * 10) } }),
    );
    await page.route('https://tiles.openfreemap.org/styles/liberty', (route) =>
      route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
    );
  });

  test('uses mocked BRouter geometry and can switch routing off', async ({ page }) => {
    let routedRequests = 0;
    await page.route('https://brouter.de/brouter**', async (route) => {
      routedRequests++;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { 'track-length': '150' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [19.94, 50.06, 200],
                  [19.945, 50.065, 210],
                  [19.95, 50.07, 220],
                ],
              },
            },
          ],
        }),
      });
    });
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Map Explorer').first().click();
    await page.waitForURL('**/map');
    const dismissEmpty = page.getByRole('button', { name: 'Close empty state notice' });
    if (await dismissEmpty.count()) await dismissEmpty.click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    const canvas = page.locator('.maplibregl-canvas').first();
    await expect(canvas).toBeVisible({ timeout: 10000 });
    await canvas.click({ position: { x: 420, y: 160 } });
    await canvas.click({ position: { x: 500, y: 220 } });

    await expect.poll(() => routedRequests).toBeGreaterThan(0);
    await expect(page.locator('app-trail-creator-panel .creator-stat').nth(1)).toContainText(/2/);
    await expect(page.locator('.creator-routing__pending')).toHaveCount(0);
    const routingToggle = page.getByRole('checkbox', { name: 'Follow trails' });
    await expect(routingToggle).toBeEnabled();
    const markers = page.locator('app-creator-waypoints span');
    const snappedEnd = await markers.nth(1).boundingBox();
    await page.locator('.creator-switch').filter({ has: routingToggle }).click();
    await expect(routingToggle).not.toBeChecked();
    await canvas.click({ position: { x: 560, y: 260 } });
    await expect(markers).toHaveCount(3);
    expect(await markers.nth(1).boundingBox()).toEqual(snappedEnd);
    await expect.poll(() => routedRequests).toBe(1);
    const profile = page.locator('.creator-elevation');
    await expect(profile).toBeVisible();
    await profile.click();
    await expect(page.locator('app-trail-creator-panel app-elevation-profile')).toBeVisible();
    expect(routedRequests).toBe(1);
  });

  test('clicking a straight leg inserts a point without moving the finish', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    await page.locator('.creator-switch').filter({
      has: page.getByRole('checkbox', { name: 'Follow trails' }),
    }).click();
    const canvas = page.locator('.maplibregl-canvas').first();
    const markers = page.locator('app-creator-waypoints span');
    const click = (x: number, y: number) => canvas.click({ position: { x, y } });
    await click(420, 160);
    await click(620, 160);
    await click(620, 320);
    await expect(markers).toHaveCount(3);
    const finish = await markers.last().boundingBox();
    await click(520, 162);
    await expect(markers).toHaveCount(4);
    expect(await markers.last().boundingBox()).toEqual(finish);
    expect((await markers.nth(1).boundingBox())!.x).toBeLessThan((await markers.nth(2).boundingBox())!.x);
    await page.keyboard.press('Escape');
    await click(620, 240);
    await expect(markers).toHaveCount(5);
    expect(await markers.last().boundingBox()).toEqual(finish);
    await page.getByRole('button', { name: 'Undo last change' }).click();
    await expect(markers).toHaveCount(4);
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(markers).toHaveCount(5);
    await page.getByRole('button', { name: 'Add points' }).click();
    await click(470, 160);
    await expect(markers).toHaveCount(6);
    expect(await markers.last().boundingBox()).toEqual(finish);
  });

  test('explains routing limits and keeps the new finish when BRouter stays busy', async ({ page }) => {
    let requests = 0;
    await page.route('https://brouter.de/brouter**', async (route) => {
      requests++;
      await route.fulfill({
        status: 400,
        body: 'operation killed by thread-priority-watchdog after 0 seconds',
      });
    });
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    const info = page.getByTitle('Routing limits');
    await info.click();
    await expect(page.getByText(/one request at a time.*15 seconds/)).toBeVisible();
    await info.click();
    const toggle = page.locator('.creator-switch').filter({
      has: page.getByRole('checkbox', { name: 'Follow trails' }),
    });
    await toggle.click();
    const canvas = page.locator('.maplibregl-canvas').first();
    await canvas.click({ position: { x: 420, y: 160 } });
    await canvas.click({ position: { x: 500, y: 220 } });
    await page.getByRole('button', { name: 'Edit points' }).click();
    await toggle.click();
    await page.getByRole('button', { name: 'Add points' }).click();
    await canvas.click({ position: { x: 600, y: 280 } });
    const status = page.locator('.creator-routing__pending');
    await expect(status).toContainText('Retrying 1 of 2');
    await expect(status).toContainText('Retrying 2 of 2');
    await expect(page.locator('.creator-warning')).toContainText('straight');
    await expect(page.locator('.creator-routing-spinner')).toHaveCount(0);
    await expect(page.locator('app-creator-waypoints span')).toHaveCount(3);
    expect(requests).toBe(3);

    // Splitting the failed leg should retry just the two shorter sections.
    const legs: string[][] = [];
    await page.route('https://brouter.de/brouter**', async (route) => {
      const pair = new URL(route.request().url()).searchParams.get('lonlats')!.split('|');
      legs.push(pair);
      const coordinates = pair.map((point) => point.split(',').map(Number));
      await route.fulfill({ json: {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          properties: { 'track-length': '150' },
          geometry: { type: 'LineString', coordinates },
        }],
      } });
    });
    await canvas.click({ position: { x: 550, y: 250 } });
    await expect(page.locator('app-creator-waypoints span')).toHaveCount(4);
    await expect(page.locator('.creator-warning')).toHaveCount(0);
    await expect(page.locator('.creator-routing-spinner')).toHaveCount(0);
    expect(legs).toHaveLength(2);
    expect(legs[0][1]).toBe(legs[1][0]);
  });

  test('dragging a draft waypoint reroutes both legs and supports undo and redo', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    let requests = 0;
    let release!: () => void;
    const waitForDropCheck = new Promise<void>((resolve) => (release = resolve));
    await page.route('https://brouter.de/brouter**', async (route) => {
      requests++;
      if (requests > 4) await waitForDropCheck;
      const [a, b] = new URL(route.request().url()).searchParams
        .get('lonlats')!
        .split('|')
        .map((pair) => pair.split(',').map(Number));
      await route.fulfill({
        json: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { 'track-length': '150' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [...a, 100],
                  [a[0], b[1], 120],
                  [...b, 110],
                ],
              },
            },
          ],
        },
      });
    });
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    await expect(page.locator('.creator-panel')).toBeVisible();
    const canvas = page.locator('.maplibregl-canvas').first();
    for (const [x, y] of [
      [255, 180],
      [490, 370],
      [748, 215],
    ]) {
      await canvas.click({ position: { x, y } });
    }
    await expect(page.locator('app-creator-waypoints span')).toHaveCount(3);
    await expect(page.locator('.creator-routing__pending')).toHaveCount(0);
    await expect(page.locator('.creator-elevation')).toBeVisible();
    const stat = page.locator('.creator-stat__value').first();
    const original = await stat.innerText();
    const point = page.locator('app-creator-waypoints span').nth(1);
    const box = (await point.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 95, { steps: 6 });
    await page.mouse.up();
    await expect(stat).not.toHaveText(original);
    await expect(page.locator('.creator-routing__pending')).toHaveCount(0);
    await expect(page.locator('.creator-elevation')).toBeVisible();
    expect(requests).toBe(4);
    const changed = await stat.innerText();
    await page.getByRole('button', { name: 'Undo last change' }).click();
    await expect(stat).toHaveText(original);
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(stat).toHaveText(changed);

    // Drag the native map handle beneath the numbered marker, holding back the network
    // response to check feedback independently of provider latency.
    const end = page.locator('app-creator-waypoints span').last();
    const before = (await end.boundingBox())!;
    const x = before.x + before.width / 2;
    const y = before.y + before.height + 8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 100, { steps: 16 });
    expect(requests).toBe(4);
    await page.mouse.up();
    await expect(page.locator('.creator-routing__pending')).toBeVisible();
    const spinner = page.locator('.creator-routing-spinner');
    await expect(spinner.getByRole('status')).toBeVisible();
    await expect(spinner).toHaveCSS('pointer-events', 'none');
    const bounds = (await spinner.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(bounds.x + bounds.width / 2).toBeCloseTo(viewport.width / 2, 0);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(viewport.height / 2, 0);
    await expect.poll(() => requests).toBe(5);
    expect((await end.boundingBox())!.x).toBeGreaterThan(before.x + 50);
    await expect(stat).toHaveText(changed);
    release();
    await expect(page.locator('.creator-routing__pending')).toHaveCount(0);
    await expect(spinner).toHaveCount(0);
    await expect(stat).not.toHaveText(changed);
    expect(requests).toBe(5);
    await page.setViewportSize({ width: 1280, height: 650 });
    await expect(page.locator('.creator-submit')).toBeInViewport({ ratio: 1 });
    for (const selector of ['.creator-panel', '.creator-body']) {
      expect(await page.locator(selector).evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
        0,
      );
    }
    await expect(page.locator('.creator-panel__footer').getByText('Cancel')).toHaveCount(0);
  });

  test('both creator dropdowns accept clicks across their full width', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    const fields = page.locator('.creator-select-wrap');
    await expect(fields).toHaveCount(2);
    for (const field of await fields.all()) {
      const select = field.locator('select');
      await expect(select).toBeVisible();
      const hitsSelect = await field.evaluate((wrap) => {
        const { left, width, top, height } = wrap.getBoundingClientRect();
        const select = wrap.querySelector('select');
        return [2, 18, width / 2, width - 18, width - 2].every(
          (x) => document.elementFromPoint(left + x, top + height / 2) === select,
        );
      });
      expect(hitsSelect).toBe(true);
    }
  });

  test('keeps Strava heatmap options above the route creator', async ({ page }) => {
    await page.route('https://content-a.strava.com/**', (route) =>
      route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      }),
    );
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    await expect(page.locator('.creator-panel')).toBeVisible();
    const heatmap = page.getByRole('button', { name: 'Show Strava global heatmap' });
    await heatmap.click();
    await page.getByRole('button', { name: 'Log in to Strava' }).click({ trial: true });
    await heatmap.click();

    // Simulate extension auth without a real Strava session or tile requests.
    await page.evaluate(() => {
      Reflect.set(window, 'chrome', {
        cookies: { get: async () => ({ value: 'test' }) },
        declarativeNetRequest: { updateSessionRules: async () => {} },
      });
    });
    await heatmap.click();
    const options = page.locator('.map-layer-menu-item');
    await expect(options.first()).toBeVisible();
    for (const option of await options.all()) {
      await option.click({ position: { x: 16, y: 20 }, trial: true });
    }
    await options.filter({ hasText: 'Ride' }).click();
    await page.getByRole('slider', { name: 'Adjust Strava heatmap opacity' }).click();
    await expect(page.locator('.creator-panel')).toBeVisible();
  });

  test('keeps the Maptoolkit map off while planning and brings it back', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.text().includes('TypeError')) errors.push(message.text());
    });
    await page.route('https://styles.maptoolkit.org/hiking.json', (route) =>
      route.fulfill({
        json: {
          version: 8,
          sources: { mtk: { type: 'vector', url: 'https://tiles.maptoolkit.org/mtk.json' } },
          layers: [],
        },
      }),
    );
    await page.route('https://tiles.maptoolkit.org/**', (route) =>
      route.fulfill({ json: { tilejson: '3.0.0', tiles: ['https://tiles.maptoolkit.org/{z}/{x}/{y}'] } }),
    );
    await page.route('https://brouter.de/brouter**', (route) => route.abort());
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.getByRole('button', { name: 'Close empty state notice' }).click();

    const layers = page.getByRole('button', { name: 'Switch map layer' });
    const hiking = page.locator('.map-layer-menu-item', { hasText: 'Hiking (Maptoolkit)' });
    const hikingMap = page.locator('.map-container.maptoolkit-basemap');
    const creator = page.locator('app-trail-creator-panel');
    const close = page.getByRole('button', { name: 'Cancel and close route creator' });
    await layers.click();
    await hiking.click();
    await expect(hikingMap).toBeVisible();

    // New route: the default map takes over, and drawing and saving still work.
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    await expect(creator).toBeVisible();
    await expect(page.getByText(/isn't available while planning a route/)).toBeVisible();
    await expect(hikingMap).toHaveCount(0);
    await layers.click();
    await expect(hiking).toBeDisabled();
    await expect(hiking).toContainText('Not available while planning a route');
    await layers.click();
    const canvas = page.locator('.maplibregl-canvas').first();
    await canvas.click({ position: { x: 420, y: 160 } });
    await canvas.click({ position: { x: 500, y: 220 } });
    await expect(page.locator('app-creator-waypoints span')).toHaveCount(2);
    await page.locator('#creator-name').fill('Hiking map test');
    await page.getByRole('button', { name: 'Save Route' }).click();
    await expect(creator).toHaveCount(0);
    await expect(hikingMap).toBeVisible();

    // Editing the saved route is route planning too.
    const editRoute = async () => {
      await page.getByRole('button', { name: 'More actions for Hiking map test' }).click();
      await page.getByRole('menuitem', { name: 'Edit route' }).click();
      await expect(creator).toBeVisible();
    };
    await editRoute();
    await expect(hikingMap).toHaveCount(0);
    await close.click();
    await expect(hikingMap).toBeVisible();

    // Leaving the page mid-plan ends planning as well.
    await editRoute();
    await page.getByText('Logbook', { exact: true }).first().click();
    await page.getByText('Map Explorer').first().click();
    await expect(hikingMap).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('opens beside the layer controls and keeps them clear after resizing or dragging', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${PORT}/app/index.html#/map`);
    await page.evaluate(() =>
      localStorage.setItem('trailroam.trailCreator.panelPosition', '{"left":400,"top":40}'),
    );
    await page.getByRole('button', { name: 'Close empty state notice' }).click();
    const open = page.getByRole('button', { name: 'Create a planned route' });
    await open.click();
    const panel = page.locator('app-trail-creator-panel');
    const controls = page.locator('.map-layer-btn-group');
    const gap = async () => {
      const box = (await panel.boundingBox())!;
      return (await controls.boundingBox())!.x - box.x - box.width;
    };
    // The map shell border and subpixel rounding can shift the nominal 16px gap slightly.
    const expectBesideControls = () =>
      expect.poll(async () => Math.abs((await gap()) - 16)).toBeLessThanOrEqual(2);
    await expect(panel).toBeVisible();
    await expectBesideControls();
    const layers = page.getByRole('button', { name: 'Switch map layer' });
    await layers.click();
    const options = controls.locator('.map-layer-menu-item');
    await expect(options.first()).toBeVisible();
    await expect(options.filter({ hasText: 'Hiking (Maptoolkit)' })).toBeDisabled();
    // Test the side overlapping the creator without switching basemaps.
    for (const option of await options.and(page.locator(':enabled')).all()) {
      await option.click({ position: { x: 16, y: 20 }, trial: true });
    }
    await layers.click();
    await expect(options).toHaveCount(0);
    await page.setViewportSize({ width: 1680, height: 900 });
    await expectBesideControls();
    const header = (await panel.locator('.creator-panel__header').boundingBox())!;
    await page.mouse.move(header.x + 60, header.y + 12);
    await page.mouse.down();
    await page.mouse.move(header.x + 220, header.y + 12, { steps: 4 });
    await expectBesideControls();
    await page.mouse.move(header.x - 180, header.y + 12, { steps: 4 });
    await page.mouse.up();
    await expect.poll(gap).toBeGreaterThan(200);
    await page.getByRole('button', { name: 'Cancel and close route creator' }).click();
    await open.click();
    await expectBesideControls();
  });

  test('enter creator mode, draw a point-to-point route, save, and see it render', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    let elevationRequests = 0;
    await page.route('https://api.open-meteo.com/**', (route) => {
      elevationRequests++;
      return route.abort();
    });
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Map Explorer').first().click();
    await page.waitForURL('**/map');
    await expect(page.locator('.map-page-layout')).toBeVisible({ timeout: 15000 });

    // Enter creator mode: the pencil button is hidden once active, and the single creator panel
    // mounts. A fresh database shows a full-map "empty state" overlay that intercepts pointer
    // events; a user dismisses it first, so do the same here before clicking the pencil toggle.
    const dismissEmpty = page.getByRole('button', { name: 'Close empty state notice' });
    if ((await dismissEmpty.count()) > 0) {
      await dismissEmpty.click();
    }
    await page.getByRole('button', { name: 'Create a planned route' }).click();
    // The panel is lazy-loaded via @defer (when creatorMode()), so its chunk fetches on first
    // entry. Wait for content inside the panel — not just the host element — to confirm the chunk
    // loaded and rendered. The panel's accessible name and onboarding instruction are stable
    // user-visible contracts before any waypoint is drawn.
    const creatorPanel = page.getByRole('region', { name: 'Create route panel' });
    await expect(creatorPanel).toBeVisible({ timeout: 10000 });
    await expect(
      creatorPanel.getByText(/click on the map to start drawing your route/i),
    ).toBeVisible();

    const expandPanel = page.getByRole('button', { name: 'Expand activities panel' });
    await expect(expandPanel).toBeVisible();
    await expandPanel.click();
    await expect(page.locator('.panel-source-filter')).toBeInViewport();
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(expandPanel).toBeVisible();
    await expect(page.locator('#creator-sport')).toBeVisible();
    await creatorPanel
      .locator('.creator-switch')
      .filter({
        has: page.getByRole('checkbox', { name: 'Follow trails' }),
      })
      .click();

    const fetchElevation = creatorPanel.getByRole('checkbox', { name: 'Fetch missing elevation' });
    await expect(fetchElevation).toBeChecked();
    await expect(fetchElevation).toHaveAccessibleDescription(
      'Use Open-Meteo when elevation is unavailable from the route.',
    );
    await creatorPanel.getByText('Fetch missing elevation', { exact: true }).click();
    await expect(fetchElevation).not.toBeChecked();

    // Draw a small route: click twice on the map canvas to place two waypoints. Terra Draw reacts
    // to MapLibre click events dispatched from the canvas. Click toward the centre-right of the
    // canvas — the left activity panel overlaps the left edge and would otherwise intercept.
    const canvas = page.locator('.maplibregl-canvas').first();
    await expect(canvas).toBeVisible({ timeout: 10000 });
    await canvas.click({ position: { x: 420, y: 160 } });
    await canvas.click({ position: { x: 500, y: 220 } });

    // The live point-count readout should now reflect at least two points.
    const pointsStat = page.locator('app-trail-creator-panel .creator-stat').nth(1);
    await expect(pointsStat).toContainText(/Waypoints\s*[2-9]/, { timeout: 8000 });

    await expect(page.locator('app-creator-waypoints span')).toHaveCount(2);
    const scrollHint = creatorPanel.locator('.creator-route-points__hint');
    await expect(scrollHint).toHaveCount(0);
    for (let i = 1; i <= 4; i++) {
      await canvas.click({ position: { x: 500 + i * 60, y: 220 + i * 45 } });
    }
    const list = creatorPanel.locator('.creator-route-points__list');
    await expect(list.locator('li')).toHaveCount(6);
    await expect(list.locator('li').last()).toBeInViewport({ ratio: 1 });
    await expect(scrollHint).toHaveText('Scroll ↑');
    await list.hover();
    await page.mouse.wheel(0, -30);
    await expect(scrollHint).toHaveText('Scroll ↕');
    await page.mouse.wheel(0, -400);
    await expect(scrollHint).toHaveText('Scroll ↓');
    await expect(list.locator('li').first()).toBeInViewport({ ratio: 1 });
    await expect(creatorPanel.getByRole('button', { name: 'Next points' })).toHaveCount(0);
    await expect(page.locator('#creator-name')).not.toBeFocused();
    await expect(page.locator('.creator-submit')).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Minimize route panel' }).click();
    await page.getByRole('button', { name: /Expand route panel/ }).click();
    await page.getByRole('button', { name: 'Edit points' }).click();
    await expect(page.getByRole('button', { name: 'Add points' })).toBeVisible();
    const markers = page.locator('app-creator-waypoints span');
    const originalSecond = await markers.nth(1).evaluate((el) => el.getAttribute('style'));
    const originalPenultimate = await markers.nth(4).evaluate((el) => el.getAttribute('style'));
    await list.getByRole('button', { name: 'Remove route point 1' }).click();
    await expect(markers).toHaveCount(5);
    await expect(markers.first()).toHaveAttribute('style', originalSecond!);
    await list.getByRole('button', { name: 'Remove route point 5' }).click();
    await expect(markers).toHaveCount(4);
    await expect(markers.last()).toHaveAttribute('style', originalPenultimate!);
    const addPoints = page.getByRole('button', { name: 'Add points' });
    await addPoints.click();
    await expect(addPoints).toHaveAttribute('aria-pressed', 'true');
    await canvas.hover({ position: { x: 470, y: 180 } });
    await expect(canvas).toHaveCSS('cursor', 'crosshair');
    await markers.first().hover();
    await expect(markers.first()).toHaveCSS('cursor', 'move');
    await canvas.hover({ position: { x: 500, y: 220 } });
    await expect(canvas).toHaveCSS('cursor', 'move');
    await canvas.click({ position: { x: 500, y: 220 } });
    await expect(markers).toHaveCount(4);
    await canvas.click({ position: { x: 470, y: 180 } });
    await expect(markers).toHaveCount(5);
    await expect(markers.nth(3)).toHaveAttribute('style', originalPenultimate!);
    await expect(list.locator('li').last()).toContainText('Finish');
    await canvas.click({ position: { x: 590, y: 190 } });
    await expect(markers).toHaveCount(6);
    await page.keyboard.press('Escape');
    await expect(addPoints).toHaveAttribute('aria-pressed', 'false');
    await canvas.click({ position: { x: 650, y: 200 } });
    await expect(markers).toHaveCount(6);
    await page.locator('.creator-submit-help').click();
    await page.locator('#creator-name').fill('E2E Test Loop');
    const focusFits = await page.locator('#creator-name').evaluate((input) => {
      const body = input.closest('.creator-body')!;
      const style = getComputedStyle(input);
      const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return input.matches(':focus-visible') &&
        input.getBoundingClientRect().bottom + ring <= body.getBoundingClientRect().bottom;
    });
    expect(focusFits).toBe(true);
    await page.locator('#creator-date').fill('2031-04-15');
    await page.getByText('Logbook', { exact: true }).first().click();
    await expect(page.getByText('Discard the route in progress?')).toBeVisible();
    await page.locator('.dialog-cancel-btn').click();
    await page.getByRole('button', { name: 'Save Route' }).click();

    // On save the creator exits and the route renders on the map. The panel unmounts and the
    // pencil button reappears, signalling creator mode has ended cleanly.
    await expect(page.locator('app-trail-creator-panel')).toBeHidden({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Create a planned route' })).toBeVisible({
      timeout: 5000,
    });
    await expandPanel.click();
    await expect(page.locator('.panel-source-filter')).toBeInViewport();
    await page.getByRole('button', { name: 'More actions for E2E Test Loop' }).click();
    await page.getByRole('menuitem', { name: 'Edit route' }).click();
    await expect(page.locator('#creator-date')).toHaveValue('2031-04-15');
    await expect(fetchElevation).not.toBeChecked();
    expect(elevationRequests).toBe(0);
    await page.getByRole('button', { name: 'Cancel and close route creator' }).click();
    await expect(creatorPanel).toBeHidden();
  });
});
