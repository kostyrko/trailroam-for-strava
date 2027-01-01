# TrailRoam for Strava privacy policy

Updated December 30, 2026 for version 2.1.0

## What TrailRoam stores

TrailRoam stores your activity library, GPS tracks, recorded metrics, trails, planned routes, saved places, sync history and preferences in your browser profile. Recent searches also stay in browser storage. If you import a Strava archive, TrailRoam reads the ZIP on your computer and keeps only the activities and their tracks. It does not upload the file or open the photos, messages and other personal data in it. TrailRoam has no cloud account, backend, advertising or analytics. The developer does not receive a copy of your activity library.

TrailRoam does not encrypt this data. Anyone who can use your browser profile, or read its files on your computer, can see it, including GPS tracks that may show where you live. Lock your computer when you leave it, turn on disk encryption, and use a separate browser profile on a shared computer.

## When information leaves your browser

Your browser connects directly to the services below. These providers receive your IP address and the information needed for each request. A route or selected point can reveal sensitive locations, including your home. The providers apply their own privacy and retention practices.

| Feature | What the service receives |
|---|---|
| Strava sync and resync | Strava receives authenticated requests for activity lists and recorded data, including activity IDs. TrailRoam uses your signed-in browser session to download activities and routes. You never enter your Strava password into TrailRoam. |
| Maps | OpenFreeMap, OpenTopoMap, Maptoolkit, VersaTiles or Esri receive map resource and tile requests for the area and zoom level shown. The Maptoolkit hiking map also loads terrain shading from Mapterhorn. These requests can reveal the area you view. TrailRoam draws your activity tracks locally. |
| Marked trails | GitHub Pages receives a request when you open the **Marked trails** menu, and another when you download a country, so it learns which country you chose. The trails then stay on your device, and TrailRoam compares them with your activities locally. |
| Strava heatmap | Checking availability and displaying the overlay requests tiles from Strava. TrailRoam reads Strava heatmap cookies and installs a temporary browser rule that sends them to Strava for heatmap images. The rule is removed when you close the browser. |
| Place search and naming | Photon (Komoot) receives place-name queries as you type. When you select a map point to save a place, TrailRoam can send its coordinates to Photon to suggest a name. Typing a recognized coordinate pair into search is handled locally. |
| Follow trails | BRouter receives waypoint coordinates and the routing profile to calculate paths when you draw or edit routes. Turn off **Follow trails** for straight lines. |
| Fetch missing elevation | When you draw, edit or save a planned route without complete elevations, TrailRoam sends route coordinates to Open-Meteo to look up terrain heights. This can include points along an imported route you edit. This option is on by default and is independent of **Follow trails**. |

To avoid both route-planning lookups, turn off **Follow trails** and **Fetch missing elevation** in Create Route before drawing or editing. Your elevation preference is remembered in this browser. Existing elevations that still match the route are kept. Map requests still occur when you view the map.

## Your controls

- In **Settings**, use **Backup** to download a local copy. Backups and exported tracks are not encrypted, so anyone who gets the file can read it. They can contain location history. Keep them private and delete downloaded copies separately.
- An optional **Backup reminder** stores the interval and time you choose. It runs in your browser and never sends or saves a backup by itself.
- **Clear synced local data** removes activities, recorded routes and sync history from this browser. This includes files you imported, and Strava cannot restore GPX, FIT and TCX files that were never uploaded there. It leaves Strava originals, saved places, planned routes and settings intact. Trails need activities, so they are removed too.
- **Delete all my data** permanently removes everything TrailRoam stores in this browser, including saved places, planned routes, trails and settings. Backups you downloaded and your data on Strava are not deleted.
- Deleting an activity also deletes its GPS track. Versions before 2.0.1 kept the track in the local database. TrailRoam removes those leftovers when you open it after updating.
- To inspect the local database, open Chrome DevTools → Application → IndexedDB → `trailroam_for_strava`. Removing the extension removes its local storage. Back up anything you want to keep first.

## Questions

[Contact the developer through GitHub](https://github.com/kostyrko/trailroam-for-strava/issues). Issues are public. Omit private routes, backups and account details.
