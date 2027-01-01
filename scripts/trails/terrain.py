"""Lists the terrain tiles under the routes: x, y and the file to keep each in."""
import math
import pickle
import sys

SIZE = 2 ** 11
work, *countries = sys.argv[1:]
tiles = set()
for country in countries:
    with open(f"{work}/{country}.pkl", "rb") as file:
        nodes = pickle.load(file)[2]
    for lon, lat in nodes.values():
        y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * SIZE
        tiles.add((int((lon + 180) / 360 * SIZE), int(y)))
for x, y in sorted(tiles):
    print(x, y, f"{work}/dem11/{x}_{y}.webp")
