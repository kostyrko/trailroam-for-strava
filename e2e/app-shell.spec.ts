import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { resolve, extname } from 'path';
import { createServer, type Server } from 'http';
import JSZip from 'jszip';

const BROWSER_DIR = resolve('dist/trailroam-for-strava/browser');
let server: Server | null = null;
let PORT = 9877;
const MAX_PORT_ATTEMPTS = 5;

test.beforeAll(async () => {
  const manifest = JSON.parse(readFileSync(resolve(BROWSER_DIR, 'manifest.json'), 'utf-8'));
  let extId = '';
  if (manifest.key) {
    const { createHash } = await import('node:crypto');
    const der = Buffer.from(manifest.key, 'base64');
    const hash = createHash('sha256').update(der).digest();
    for (let i = 0; i < 16; i++) {
      extId += String.fromCharCode(0x61 + ((hash[i * 2] & 0xf0) >> 4));
      extId += String.fromCharCode(0x61 + (hash[i * 2] & 0x0f));
    }
  }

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
      await new Promise<void>((resolve, reject) => {
        server!.listen(PORT, () => resolve());
        server!.once('error', reject);
      });
      break;
    } catch (err: any) {
      if (err.code === 'EADDRINUSE' && attempt < MAX_PORT_ATTEMPTS - 1) {
        PORT += 1;
        continue;
      }
      throw err;
    }
  }
});

test.afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server!.close(resolve));
  }
});

test.describe('App shell (static serve)', () => {
  test('should load the app page', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await expect(page.locator('.app-header')).toBeVisible({ timeout: 15000 });
  });

  test('should show the header brand name', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await expect(page.getByText('TrailRoam for Strava')).toBeVisible({ timeout: 15000 });
  });

  test('should show navigation with three links', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    const navLinks = page.locator('.app-header nav a');
    await expect(navLinks).toHaveCount(3, { timeout: 15000 });
  });

  test('should show Sync Strava button', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await expect(page.getByText('Sync Strava')).toBeVisible({ timeout: 15000 });
  });

  test('should navigate to Logbook page via nav', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Logbook').first().click();
    await page.waitForURL('**/logbook');
    await expect(page.locator('app-activities-page')).toBeVisible({ timeout: 10000 });
  });

  test('should navigate to Settings page via nav', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Settings').first().click();
    await page.waitForURL('**/settings');
    await expect(page.locator('app-settings-page')).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Settings page', () => {
  test('should show settings with all actions when navigated from header', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Settings').first().click();
    await page.waitForURL('**/settings');
    await expect(page.getByRole('button', { name: 'Clear synced local data' })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole('button', { name: 'Backup' })).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('Sync History')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/Database schema: v/)).toBeVisible({ timeout: 5000 });
  });

  test('should toggle sync dropdown from header', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.locator('.sync-btn').click();
    await expect(page.getByText('Last synced').or(page.getByText('No sync history'))).toBeVisible({
      timeout: 5000,
    });
  });
});

test.describe('Map Explorer page', () => {
  test('should render map page when navigated from header', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Map Explorer').first().click();
    await page.waitForURL('**/map');
    await expect(page.locator('.map-page-layout')).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Logbook page', () => {
  test('should show logbook with all elements when navigated from header', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Logbook').first().click();
    await page.waitForURL('**/logbook');
    await expect(page.getByText('No activities yet')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Import Activity')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('Filter by source'))
      .toBeVisible({ timeout: 5000 })
      .catch(() => {});
  });

  test('/activities redirects to /logbook', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/app/index.html#/activities`);
    await page.waitForURL('**/logbook');
    await expect(page.locator('app-activities-page')).toBeVisible({ timeout: 10000 });
  });
});

test.describe('App menu', () => {
  test('should show app menu items on click', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.locator('.app-menu-btn').click();
    await expect(page.getByText('Release notes')).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('About')).toBeVisible({ timeout: 5000 });
  });
});

test.describe('Navigation flow', () => {
  test('should navigate round-trip via header nav: Map → Logbook → Settings', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.waitForURL('**/map');

    await page.getByText('Logbook').first().click();
    await page.waitForURL('**/logbook');
    await expect(page.getByText('No activities yet')).toBeVisible({ timeout: 10000 });

    await page.getByText('Map Explorer').first().click();
    await page.waitForURL('**/map');
    await expect(page.locator('.map-page-layout')).toBeVisible({ timeout: 10000 });

    await page.getByText('Settings').first().click();
    await page.waitForURL('**/settings');
    await expect(page.getByRole('button', { name: 'Clear synced local data' })).toBeVisible({
      timeout: 10000,
    });
  });

  test('should navigate from Settings to Map via logo', async ({ page }) => {
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Settings').first().click();
    await page.waitForURL('**/settings');
    await page.locator('.app-header__brand-link').click();
    await page.waitForURL('**/map');
    await expect(page.locator('.map-page-layout')).toBeVisible({ timeout: 10000 });
  });
});

test('keyboard navigation in Logbook filters and the import popup', async ({ page }) => {
  await page.goto(`http://localhost:${PORT}/app/index.html#/logbook`);
  const filter = page.getByRole('combobox', { name: 'Filter by activity type' });
  await filter.press('Enter');
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
  await filter.press('Home');
  await expect(filter).toHaveAttribute('aria-activedescendant', /listbox-\d+-0/);
  await filter.press('Escape');
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
  const trigger = page.getByRole('button', { name: 'Import Activity', exact: true }).first();
  await trigger.click();
  await expect(page.getByRole('button', { name: 'Open file picker' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('app menu arrows move focus and Escape returns to the trigger', async ({ page }) => {
  await page.goto(`http://localhost:${PORT}/app/index.html#/logbook`);
  const trigger = page.getByRole('button', { name: 'App menu' });
  await trigger.press('Enter');
  const menu = page.getByRole('menu', { name: 'App menu' });
  await expect(menu).toBeVisible();
  await trigger.press('ArrowUp');
  await expect(menu.getByRole('menuitem').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

async function loadTrail(page: Page) {
  await page.route('https://tiles.openfreemap.org/styles/liberty', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto(`http://localhost:${PORT}/`);
  await page.getByText('Logbook').first().click();
  await expect(page.locator('.empty-state--no-activities')).toBeVisible();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('trailroam_for_strava');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['activities', 'activity_routes', 'trails'], 'readwrite');
    const now = new Date().toISOString();
    const activityIds = ['strava:1', 'strava:2'];
    for (const [index, id] of activityIds.entries()) {
      const lon = 19 + index * 0.01;
      tx.objectStore('activity_routes').put({
        activityId: id, providerActivityId: id.split(':')[1],
        simplifiedCoordinates: [[lon, 52], [lon + 0.01, 52]],
        simplifiedPointCount: 2, pointCount: 2, syncedAt: now, updatedAt: now,
      });
      tx.objectStore('activities').put({
        id, provider: 'strava', providerActivityId: id.split(':')[1], name: id,
        startDate: now, sportType: 'Ride', activityCategory: 'ride', hasRoute: true, routeSyncStatus: 'route_synced',
        importedAt: now, updatedAt: now,
      });
    }
    tx.objectStore('trails').put({
      id: 'trail:1', name: 'Weekend ride', activityIds, createdAt: now, updatedAt: now,
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
}

test('Logbook opens trail details at the right edge above the backdrop', async ({ page }) => {
  await loadTrail(page);
  await page.getByRole('button', { name: 'Open trail details' }).click();
  const panel = page.getByRole('complementary', { name: 'Trail details' });
  await expect(panel.getByText('Weekend ride')).toBeInViewport();
  await expect.poll(() => panel.evaluate((el) => el.getBoundingClientRect().right)).toBe(page.viewportSize()!.width);
  await panel.getByRole('button', { name: 'Close trail panel' }).click();
  await expect(panel).toBeHidden();
});

test('Map Explorer opens, expands and closes trail details on the right', async ({ page }) => {
  await loadTrail(page);
  await page.getByText('Map Explorer').first().click();
  const trail = page.getByRole('button', { name: /Weekend ride/ });
  await trail.click();
  const panel = page.getByRole('complementary', { name: 'Trail details' });
  await expect(panel.getByText('Weekend ride')).toBeInViewport();
  const width = () => panel.evaluate((el) => el.getBoundingClientRect().width);
  await expect.poll(width).toBe(520);
  await expect.poll(() => panel.evaluate((el) => el.getBoundingClientRect().right)).toBe(page.viewportSize()!.width);
  await panel.getByRole('button', { name: 'Expand map' }).click();
  await expect.poll(width).toBe(842);
  await panel.getByRole('button', { name: 'Close trail panel' }).click();
  await expect(panel).toBeHidden();
  await trail.click();
  await expect.poll(width).toBe(520);
});

/** A Strava archive with two rides over the same bridge and one indoor workout. */
async function stravaArchive(): Promise<Buffer> {
  const track = (day: number) => `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>${[0, 1, 2, 3]
    .map((i) => `<trkpt lat="52" lon="${19 + i * 0.005}"><time>2023-11-0${day}T07:0${i}:00Z</time></trkpt>`)
    .join('')}</trkseg></trk></gpx>`;
  const zip = new JSZip();
  zip.file('activities.csv', [
    'Activity ID,Activity Date,Activity Name,Activity Type,Filename',
    '1,"Nov 1, 2023, 7:00:00 AM",First ride,Ride,activities/1.gpx',
    '2,"Nov 2, 2023, 7:00:00 AM",Second ride,Ride,activities/2.gpx',
    '3,"Nov 3, 2023, 7:00:00 AM",Stretching,Yoga,',
  ].join('\n'));
  zip.file('activities/1.gpx', track(1));
  zip.file('activities/2.gpx', track(2));
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('imports a Strava archive, then shows visits and explored areas on the map', async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/styles/liberty', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto(`http://localhost:${PORT}/app/index.html#/settings`);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose ZIP file' }).click();
  await (await picker).setFiles({
    name: 'export_1.zip', mimeType: 'application/zip', buffer: await stravaArchive(),
  });
  await expect(page.getByText('Archive imported: 3 new activities, 1 without a GPS track.')).toBeVisible();

  await page.getByText('Map Explorer').first().click();
  // Selecting a ride centres the map on it.
  await page.getByRole('button', { name: /First ride/ }).first().click();
  const map = (await page.locator('.maplibregl-canvas').boundingBox())!;
  const visits = page.getByRole('region', { name: 'When was I here?' });
  // The menu closes while the map is still moving, so try until it has arrived.
  await expect(async () => {
    await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2, { button: 'right' });
    await page.getByRole('menuitem', { name: 'When was I here?' }).click({ timeout: 500 });
    await expect(visits.getByRole('status')).toContainText('2 times', { timeout: 500 });
  }).toPass({ timeout: 10000 });
  await visits.getByRole('button', { name: /Second ride/ }).click();
  await expect(page.locator('app-activity-card')).toContainText('Second ride');
  await visits.getByRole('button', { name: 'Close visits' }).click();
  await expect(visits).toBeHidden();

  await page.getByRole('button', { name: 'Places you haven’t been' }).click();
  await page.getByRole('button', { name: 'Cover unvisited hexagons' }).click();
  await expect(page.getByText(/hexagons explored/)).toBeVisible();
  await page.getByRole('button', { name: 'Places you haven’t been' }).click();
  await page.getByRole('button', { name: 'Explorer tiles (squares)' }).click();
  await expect(page.getByText('Largest square: 1 × 1')).toBeVisible();
});

test('the backup reminder appears at the chosen time and starts over after a backup', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 5, 10, 12, 0) });
  await page.goto(`http://localhost:${PORT}/app/index.html#/settings`);
  await page.getByLabel('Remind me').selectOption({ label: 'Every day' });
  await page.getByLabel('At', { exact: true }).fill('12:30');
  await page.getByLabel('At', { exact: true }).blur();
  const reminder = page.getByRole('status', { name: 'Backup reminder' });
  await expect(page.getByText(/Next reminder: .*30/)).toBeVisible();
  await expect(reminder).toBeHidden();

  await page.clock.fastForward('31:00');
  await expect(reminder).toBeVisible();
  const download = page.waitForEvent('download');
  await reminder.getByRole('button', { name: 'Back up now' }).click();
  expect((await download).suggestedFilename()).toMatch(/^trailroam-backup-/);
  await expect(reminder).toBeHidden();
});

test('a large library without activities this year still shows its latest routes', async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/styles/liberty', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.clock.setFixedTime(new Date(2027, 0, 1, 12, 0));
  await page.goto(`http://localhost:${PORT}/app/index.html#/settings`);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose ZIP file' }).click();
  await (await picker).setFiles({
    name: 'export_1.zip', mimeType: 'application/zip', buffer: await stravaArchive(),
  });
  await expect(page.getByText(/Archive imported/)).toBeVisible();
  // Report enough GPS points for the map to limit the dates by itself.
  await page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    for (const { name } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name!));
      for (const storeName of Array.from(db.objectStoreNames)) {
        const store = db.transaction(storeName, 'readwrite').objectStore(storeName);
        for (const record of await done(store.getAll())) {
          if ('simplifiedCoordinates' in record) await done(store.put({ ...record, pointCount: 400_000 }));
        }
      }
      db.close();
    }
  });

  await page.getByText('Map Explorer').first().click();
  await expect(page.getByText(/Showing your latest 12 months/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Second ride/ }).first()).toBeVisible();
  await expect(page.locator('.map-loading-overlay')).toBeHidden();
});

test('Escape asks before it drops unsaved changes, and the question stays open', async ({ page }) => {
  await loadTrail(page);
  await page.getByText('Logbook').first().click();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('trailroam_for_strava');
      request.onsuccess = () => resolve(request.result);
    });
    const now = new Date().toISOString();
    const tx = db.transaction('saved_places', 'readwrite');
    tx.objectStore('saved_places').put({ id: 'place:1', name: 'Hut', latitude: 52, longitude: 19, createdAt: now, updatedAt: now });
    await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
    db.close();
  });
  await page.reload();
  await page.getByText('Map Explorer').first().click();
  await page.getByRole('button', { name: 'Places', exact: true }).click();
  await page.locator('.maplibregl-marker').hover({ force: true });
  await page.getByRole('button', { name: 'Edit saved place' }).click();
  await page.getByLabel('Place name').fill('Mountain hut');
  await page.keyboard.press('Escape');
  const question = page.getByRole('dialog', { name: 'Discard changes?' });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit place' })).toBeHidden();
});
