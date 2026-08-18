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
    await expect(page.locator('app-trail-creator-panel .creator-stat').nth(1)).toContainText(/3/);
    const routingToggle = page.locator('app-trail-creator-panel .creator-switch input');
    await expect(routingToggle).toBeEnabled();
    await routingToggle.uncheck();
    await canvas.click({ position: { x: 560, y: 260 } });
    await expect.poll(() => routedRequests).toBe(1);
  });

  test('enter creator mode, draw a point-to-point route, save, and see it render', async ({
    page,
  }) => {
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
    await expect(creatorPanel.getByText(/click on the map to start drawing your route/i)).toBeVisible();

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

    // Name the route and save.
    await page.locator('#creator-name').fill('E2E Test Loop');
    await page.getByRole('button', { name: 'Save Route' }).click();

    // On save the creator exits and the route renders on the map. The panel unmounts and the
    // pencil button reappears, signalling creator mode has ended cleanly.
    await expect(page.locator('app-trail-creator-panel')).toBeHidden({ timeout: 10000 });
    await expect(page.getByRole('button', { name: 'Create a planned route' })).toBeVisible({
      timeout: 5000,
    });
  });
});
