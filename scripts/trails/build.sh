#!/bin/sh
# Builds the trail files that the app downloads. See README.md in this folder.
# Usage: build.sh <work folder with <country>.osm.pbf files> <output folder>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$1
out=$2
countries="slovakia czech_republic poland germany austria slovenia italy"
mkdir -p "$out" "$work/dem11"

for country in $countries; do
  osmium tags-filter --overwrite -o "$work/$country.routes.pbf" "$work/$country.osm.pbf" r/route=hiking,foot,walking
  python3 "$here/extract.py" "$work/$country.routes.pbf" "$work/$country.pkl"
done

python3 "$here/terrain.py" "$work" $countries |
  xargs -P 6 -L 1 sh -c '[ -s "$2" ] || curl -sSf --retry 4 -o "$2" "https://tiles.mapterhorn.com/11/$0/$1.webp" || rm -f "$2"'

python3 "$here/build.py" "$work" $countries

for country in $countries; do
  tippecanoe --quiet --force -o "$out/$country.pmtiles" -l trails -Z7 -z12 -S 2 -b 4 \
    --no-tile-size-limit --no-feature-limit "$work/$country.ndjson"
  cp "$work/$country.json.gz" "$out/"
done
python3 "$here/index.py" "$out" $countries
