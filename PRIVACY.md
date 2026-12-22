# TrailRoam for Strava privacy policy

Updated December 22, 2026 for version 2.0.0

## What TrailRoam stores

TrailRoam stores your activity library, GPS tracks, recorded metrics, trails, planned routes, saved places, sync history and preferences in your browser profile. Recent searches also stay in browser storage. TrailRoam has no cloud account, backend, advertising or analytics. The developer does not receive a copy of your activity library.

## When information leaves your browser

Your browser connects directly to the services below. These providers receive your IP address and the information needed for each request. A route or selected point can reveal sensitive locations, including your home. The providers apply their own privacy and retention practices.

| Feature | What the service receives |
|---|---|
| Strava sync and resync | Strava receives authenticated requests for activity lists and recorded data, including activity IDs. TrailRoam uses your signed-in browser session to download activities and routes. You never enter your Strava password into TrailRoam. |
| Maps | OpenFreeMap, OpenTopoMap, VersaTiles or Esri receive map resource and tile requests for the area and zoom level shown. These requests can reveal the area you view. TrailRoam draws your activity tracks locally. |
| Strava heatmap | Checking availability and displaying the overlay requests tiles from Strava. TrailRoam reads Strava heatmap cookies and installs a browser rule that sends them to Strava for heatmap images. |
| Place search and naming | Photon (Komoot) receives place-name queries as you type. When you select a map point to save a place, TrailRoam can send its coordinates to Photon to suggest a name. Typing a recognized coordinate pair into search is handled locally. |
| Follow trails | BRouter receives waypoint coordinates and the routing profile to calculate paths when you draw or edit routes. Turn off **Follow trails** for straight lines. |
| Fetch missing elevation | When you draw, edit or save a planned route without complete elevations, TrailRoam sends route coordinates to Open-Meteo to look up terrain heights. This can include points along an imported route you edit. This option is on by default and is independent of **Follow trails**. |

To avoid both route-planning lookups, turn off **Follow trails** and **Fetch missing elevation** in Create Route before drawing or editing. Your elevation preference is remembered in this browser. Existing elevations that still match the route are kept. Map requests still occur when you view the map.

## Your controls

- In **Settings**, use **Backup** to download a local copy. Backups and exported tracks can contain location history. Keep them private and delete downloaded copies separately.
- **Clear synced local data** removes activities, recorded routes and sync history from this browser. It leaves Strava originals, saved places, planned routes, trails and settings intact.
- To inspect the local database, open Chrome DevTools → Application → IndexedDB → `trailroam_for_strava`. Removing the extension removes its local storage. Back up anything you want to keep first.

## Questions

[Contact the developer through GitHub](https://github.com/kostyrko/trailroam-for-strava/issues). Issues are public. Omit private routes, backups and account details.
