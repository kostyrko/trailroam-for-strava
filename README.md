# Trailroam for Strava

Explore your Strava activities on one map, plan new routes and export GPX files. TrailRoam stores your library in the current Chrome profile.

## Install as unpacked extension

1. Run `npm install` to install dependencies.
2. Run `npm run build` to build and prepare the extension.
3. Open Chrome and navigate to `chrome://extensions`.
4. Enable **Developer mode** (toggle in top-right).
5. Click **Load unpacked** and select the `dist/trailroam-for-strava/browser` directory.

The extension icon will appear in the toolbar. Click it to open the popup, then click **Open TrailRoam** to launch the full app.

## Log in to Strava

Navigate to [strava.com](https://www.strava.com) and log in normally. The extension uses your existing browser session — there is no separate Strava OAuth flow.

## Sync your activities

Click **Sync activities** from any of these locations:

- **Activities page** empty state
- **Map page** empty state
- **Settings page** — Sync activities card
- **Header** — Sync dropdown → Sync activities or Sync missing routes

This opens `strava.com/dashboard` with a sync parameter. The extension fetches activity metadata and GPS routes directly in the Strava tab and saves them locally.

Already-synced activities are detected during pagination so only new activities are fetched.

## Import a Strava archive (beta)

This import is new, so back up your library first. Archives in languages other than English may import with less detail.

Use the archive when sync has problems, or to bring in your whole history at once. On strava.com, open **Settings → My Account**. Under **Download your account**, choose **Get Started**, then **Request download**. Strava emails you a link to a ZIP file.

In TrailRoam, open **Settings → Import Strava archive** and choose the ZIP. The Logbook's **Import Activity** accepts it too. The file is read on your computer and nothing is uploaded. Activities already in your library are kept as they are, and get their GPS track if it was missing. Sync and the archive can be used together without creating duplicates.

## When was I here?

Right-click the map and choose **When was I here?** to list every recorded activity that passed that spot. Saved places have the same option. Zoomed out, a click covers a wider area. The list shows the distance used.

## Explored areas

The hexagon button on the map offers two views, which also work while you plan a route:

- **Cover unvisited hexagons** darkens everywhere you have not been.
- **Explorer tiles (squares)** marks the tiles you have visited, with your largest square and largest cluster. These are zoom 14 map tiles, about 1.5 km wide in central Europe. A cluster counts tiles whose four neighbours are visited too.

Both use all recorded activities, whatever filters are set. Planned routes and virtual activities do not count.

## Backup reminder

In **Settings → Backup reminder**, choose how often and at what time TrailRoam should remind you. It is off until you turn it on. The reminder appears in the app, and the toolbar icon shows “!”. Making a backup starts the interval again.

## Create Route

In Map Explorer, choose **Create Route**. **Follow trails** sends waypoint coordinates and a routing profile to BRouter. Switch it off to connect points with straight lines.

**Fetch missing elevation** is on by default. When you draw, edit or save a route with missing elevations, TrailRoam sends route coordinates to Open-Meteo. This setting is independent of routing and is remembered locally. Turning it off keeps any available elevations that still match the route.

## Known limitations

- Back up your library before removing the extension or clearing its storage.
- Strava sync requires an active Strava session. If a large sync pauses, keep your data and follow the retry guidance.
- Use date and sport filters to reduce the number of routes on the map.

## Development

```bash
npm install
npm start          # Angular dev server
npm run build      # Production build
npm test           # Run tests
npm run check      # Build + package extension
```

## Extension permissions

The [manifest](public/manifest.json) requests the following permissions and host access.

| Permission or host | Purpose |
|---|---|
| `alarms` | Mark the toolbar icon when a backup reminder you set is due. |
| `cookies` | Read Strava heatmap signing cookies to check tile access. |
| `declarativeNetRequest` | Set authentication and response headers for Strava heatmap images. |
| `unlimitedStorage` | Keep Chrome from removing your library when the computer runs low on space. |
| `www.strava.com`, `strava.com` | Sync activities and recorded tracks with the signed-in Strava session. |
| `content-a.strava.com` | Check and display Strava heatmap tiles. |
| `tiles.openfreemap.org`, `tile.opentopomap.org`, `tiles.versatiles.org`, `server.arcgisonline.com` | Load map styles and tiles. |
| `photon.komoot.io` | Search for places and suggest names for selected coordinates. |
| `brouter.de` | Calculate paths for the selected sport and profile. |

The extension also requests missing elevations directly from `api.open-meteo.com` when enabled. This service is outside the manifest host permission list.

The **Hiking (Maptoolkit)** map loads from `maptoolkit.org` and `tiles.mapterhorn.com`. These servers accept requests from any site, so they need no host permission. Its [terms](https://www.maptoolkit.org/tos) require the Maptoolkit logo and credits to stay visible.

**Marked trails** downloads a country's hiking trails from `kostyrko.github.io` once and keeps them on the device. If the download fails, you can also load a file from the [releases](https://github.com/kostyrko/trailroam-trails/releases/latest) by hand. The data comes from OpenStreetMap, with heights from Mapterhorn. See [how the files are made](scripts/trails/README.md).

## Privacy

Your activity library is stored locally. [Read the privacy policy](PRIVACY.md) for what each online feature sends, when it happens and how to control it.

## Chrome Web Store listing

**Short description**

> Explore Strava activities on one map, plan routes and export GPX files. Your library is stored locally in Chrome.

**Full description**

> See where you’ve been and plan where to go next. Sync with your existing Strava session, or import GPX, FIT and TCX files or a Strava archive (beta).
>
> - Explore activities on one map, filter by sport or date and compare routes with the Strava heatmap.
> - See which places you have not explored yet, and when you last passed any spot on the map.
> - Review activity details and elevation profiles. Group activities into multi-stage trails.
> - Plan routes with sport-specific routing or straight lines, edit waypoints and export GPX files.
> - Back up and restore your library using local files, with an optional reminder.
>
> TrailRoam stores your library in your browser. There is no TrailRoam account, cloud sync or analytics.
>
> Sync and heatmap features connect to Strava. Map providers receive tile requests for the area you view. Photon receives place searches and coordinates for suggested place names.
>
> Follow trails sends waypoints and your routing profile to BRouter. Fetch missing elevation sends route coordinates to Open-Meteo when you draw, edit or save a planned route with missing elevations. This option is on by default. You can turn either lookup off independently in Create Route.
>
> Privacy policy https://github.com/kostyrko/trailroam-for-strava/blob/main/PRIVACY.md
