"""Writes index.json, which tells the app what it can download, and one zip a country to download by hand."""
import datetime
import json
import os
import sys
import zipfile

out, *countries = sys.argv[1:]
version = datetime.date.today().isoformat()
path = f"{out}/index.json"
before = {}
if os.path.exists(path):
    with open(path) as file:
        before = json.load(file)
index = {}
for country in countries:
    files = [f"{country}.pmtiles", f"{country}.json.gz"]
    index[country] = {"version": version, "bytes": sum(os.path.getsize(f"{out}/{name}") for name in files)}
    # A country that is published on another site stays there.
    if "url" in before.get(country, {}):
        index[country]["url"] = before[country]["url"]
with open(path, "w") as file:
    json.dump(index, file, indent=2)

zips = f"{out.rstrip('/')}-zips"
os.makedirs(zips, exist_ok=True)
for country in countries:
    with zipfile.ZipFile(f"{zips}/trailroam-trails-{country}.zip", "w") as archive:
        archive.writestr("index.json", json.dumps({country: index[country]}))
        for name in (f"{country}.pmtiles", f"{country}.json.gz"):
            archive.write(f"{out}/{name}", name)
