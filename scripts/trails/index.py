"""Writes index.json, which tells the app what it can download."""
import datetime
import json
import os
import sys

out, *countries = sys.argv[1:]
version = datetime.date.today().isoformat()
index = {country: {"version": version, "bytes": sum(os.path.getsize(f"{out}/{country}.{kind}") for kind in ("pmtiles", "json.gz"))}
         for country in countries}
with open(f"{out}/index.json", "w") as file:
    json.dump(index, file, indent=2)
