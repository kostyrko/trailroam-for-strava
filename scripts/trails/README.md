# Marked trails

These scripts turn OpenStreetMap hiking routes into the files that TrailRoam downloads for a country:

- `<country>.pmtiles`: the lines, with their colours and painted marks
- `<country>.json.gz`: names, length, climb, walking time, difficulty and surface
- `index.json`: the version and size of each country

## Build

You need Python 3 with `osmium`, `shapely`, `numpy` and `pillow`, and the `osmium` and [`tippecanoe`](https://github.com/felt/tippecanoe) command line tools. Germany needs about 10 GB of memory.

1. Download each country from <https://download.openstreetmap.fr/extracts/europe/> as `<work>/<country>.osm.pbf`. Use the names `poland`, `czech_republic`, `slovakia`, `germany`, `austria`, `slovenia` and `italy`. Slovenia isn't there: take it from <https://download.geofabrik.de/europe/slovenia.html>.
2. Run `scripts/trails/build.sh <work> <output>`.
3. Publish the output folder at the address in `TRAIL_PACKS_URL` (`src/app/map/trail-packs.ts`). The app offers an update when the version in `index.json` is newer than the one on the device.
4. Attach the files in `<output>-zips` to a new release of the same repository. Users get them from there when GitHub Pages is over its limit, and open them with **Load from a file**.

Build all countries together, so that a trail across a border gets its full length.

A country can move to another site without a new version of the app. Put its files there and add `"url": "https://.../"` to its entry in `index.json`. The site must send `Access-Control-Allow-Origin: *`, as GitHub Pages does.

To add a country, add it to `build.sh`, to the list in `build.py` and to `TRAIL_COUNTRIES`.

## Where the numbers come from

- Colours and marks are the `osmc:symbol` and `colour` tags. Routes tagged as unmarked are left out.
- Climb uses the [Mapterhorn](https://mapterhorn.com) terrain model (about 24 m a pixel) and skips ups and downs under 5 m.
- Walking time follows DIN 33466: 4 km, 300 m up or 500 m down an hour.
- Climb, time and profile follow the main course of a route. They are missing where branches or gaps make up more than a fifth of it.

The data is © OpenStreetMap contributors under the [ODbL](https://www.openstreetmap.org/copyright).
