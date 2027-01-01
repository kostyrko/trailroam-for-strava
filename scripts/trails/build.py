"""Turns extracted routes into the two files the app downloads for a country.

<country>.ndjson   the lines, for tippecanoe
<country>.json.gz  the details shown when a trail is clicked
"""
import collections
import gzip
import heapq
import json
import math
import os
import pickle
import sys

import numpy as np
from PIL import Image
from shapely.geometry import LineString, MultiLineString
from shapely.ops import linemerge

COLORS = ["red", "blue", "green", "yellow", "black", "orange", "purple", "brown", "white", "gray", "other"]
SAC = ["hiking", "mountain_hiking", "demanding_mountain_hiking", "alpine_hiking",
       "demanding_alpine_hiking", "difficult_alpine_hiking"]
PAVED = {"asphalt", "paved", "concrete", "paving_stones", "sett", "cobblestone", "concrete:plates"}
MIN_ZOOM = {"iwn": 6, "nwn": 6, "rwn": 8}
LOCAL_MIN_ZOOM = 9
DEM_ZOOM = 11
TILE_ZOOM = 12
STEP = 50  # metres between heights
MAX_GAP = 150  # metres between two parts that still belong together
MAIN_SHARE = 0.8  # of a route with branches that its main course must cover
MAX_MARKS = 4

work = sys.argv[1]
countries = sys.argv[2:]


def look(tags):
    """The colour of a route and its painted mark, or None when it isn't marked."""
    symbol = tags.get("osmc:symbol", "").strip()
    color = tags.get("colour", "").lower()
    if symbol:
        parts = symbol.split(":")
        if parts[0] == "none" or (len(parts) > 1 and parts[1] == "none" and not any(parts[2:])):
            return None
        return (parts[0] if parts[0] in COLORS else "other"), symbol
    if color in COLORS:
        return color, f"{color}:white:{color}_bar" if color in COLORS[:5] else ""
    return ("other", "") if tags.get("name") or tags.get("ref") else None


def meters(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111195


def lengths_of(points):
    """Metres between each point and the next."""
    points = np.asarray(points)
    k = np.cos(np.radians((points[1:, 1] + points[:-1, 1]) / 2))
    return np.hypot(np.diff(points[:, 0]) * k, np.diff(points[:, 1])) * 111195


def main_course(lines):
    """One line from end to end, or None. Short branches and double tracks are left out."""
    merged = linemerge(MultiLineString(lines)) if len(lines) > 1 else lines[0]
    if merged.geom_type == "LineString":
        return merged
    if len(merged.geoms) > 400:
        return None
    graph, ends = collections.defaultdict(list), []
    total = 0
    for line in merged.geoms:
        points = list(line.coords)
        length = float(lengths_of(points).sum())
        total += length
        graph[points[0]].append((points[-1], length, points))
        graph[points[-1]].append((points[0], length, points[::-1]))
    # Join parts where the mapped route has a small gap.
    ends = [point for point, edges in graph.items() if len(edges) == 1]
    for i, a in enumerate(ends):
        near = [(meters(a, b), b) for b in ends[i + 1:] if abs(a[1] - b[1]) < 0.002 and meters(a, b) <= MAX_GAP]
        for length, b in near:
            graph[a].append((b, length, [a, b]))
            graph[b].append((a, length, [b, a]))

    def farthest(start):
        best, came = {start: 0}, {}
        queue = [(0, start)]
        while queue:
            far, point = heapq.heappop(queue)
            if far > best[point]:
                continue
            for other, length, points in graph[point]:
                if far + length < best.get(other, math.inf):
                    best[other] = far + length
                    came[other] = (point, points)
                    heapq.heappush(queue, (far + length, other))
        return max(best, key=best.get), best, came

    # From the far end of the largest part to the point farthest from it.
    start = max((farthest(point) for point in {ends[0], ends[-1], ends[len(ends) // 2]}), key=lambda found: max(found[1].values()))[0] if ends else next(iter(graph))
    end, best, came = farthest(start)
    if best[end] < MAIN_SHARE * total:
        return None
    course, point = [end], end
    while point != start:
        point, points = came[point]
        course += points[::-1][1:]
    return LineString(course)


def project(lon, lat, size):
    """Web Mercator, as a position on a square of this size."""
    return (lon + 180) / 360 * size, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * size


dem = {}


def terrain(x, y):
    if (x, y) not in dem:
        if len(dem) > 400:
            dem.pop(next(iter(dem)))
        path = f"{work}/dem11/{x}_{y}.webp"
        if os.path.exists(path):
            rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float32)
            dem[x, y] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
        else:
            dem[x, y] = None
    return dem[x, y]


def heights(lon, lat):
    """Bilinear heights, or None where the terrain is missing."""
    x, y = project(lon, lat, 2 ** DEM_ZOOM * 512)
    x, y = x - 0.5, y - 0.5
    left, top = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - left, y - top
    total = np.zeros(len(x))
    for dx, dy, weight in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        px, py = left + dx, top + dy
        tx, ty = px // 512, py // 512
        for key in set(zip(tx.tolist(), ty.tolist())):
            tile = terrain(*key)
            if tile is None:
                return None
            here = (tx == key[0]) & (ty == key[1])
            total[here] += weight[here] * tile[py[here] % 512, px[here] % 512]
    return total


def climb(profile, threshold=5):
    """Small ups and downs are noise in the terrain model, so they don't count."""
    up = down = 0
    last = profile[0]
    for height in profile[1:]:
        if height - last >= threshold:
            up += height - last
            last = height
        elif last - height >= threshold:
            down += last - height
            last = height
    return up, down


def minutes(length, up, down):
    """DIN 33466: 4 km, 300 m up or 500 m down an hour; the shorter time counts half."""
    flat, steep = length / 4000, up / 300 + down / 500
    return max(5, round((max(flat, steep) + min(flat, steep) / 2) * 60 / 5) * 5)


def relief(line):
    points = np.array(line.coords)
    distance = np.concatenate([[0], np.cumsum(lengths_of(points))])
    count = max(2, round(distance[-1] / STEP) + 1)
    at = np.linspace(0, distance[-1], count)
    profile = heights(np.interp(at, distance, points[:, 0]), np.interp(at, distance, points[:, 1]))
    if profile is None:
        return {}
    if count > 4:
        profile = np.convolve(np.pad(profile, 1, "edge"), [0.25, 0.5, 0.25], "valid")
    if profile[0] > profile[-1]:
        profile = profile[::-1]
    up, down = climb(profile.tolist())
    shown = np.interp(np.linspace(0, count - 1, min(32, count)), range(count), profile)
    return {"up": int(round(up / 10) * 10), "down": int(round(down / 10) * 10),
            "min": minutes(distance[-1], up, down), "back": minutes(distance[-1], down, up),
            "top": round(float(profile.max())), "prof": [round(float(height)) for height in shown]}


def tiles_of(lines):
    """The map tiles that hold a route, as x, y and then steps from one to the next."""
    found = set()
    for line in lines:
        points = np.array(line.coords)
        for a, b in zip(points, points[1:]):
            steps = max(1, math.ceil(meters(a, b) / 200))
            t = np.linspace(0, 1, steps + 1)
            x, y = project(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 2 ** TILE_ZOOM)
            found.update(zip(x.astype(int).tolist(), y.astype(int).tolist()))
    result, last = [], (0, 0)
    for x, y in sorted(found):
        result += [x - last[0], y - last[1]]
        last = (x, y)
    return result


everything, ways, nodes, way_tags, listed = {}, {}, {}, {}, {}
for country in ["slovakia", "czech_republic", "poland", "germany", "austria", "slovenia", "italy"]:
    if os.path.exists(f"{work}/{country}.pkl"):
        with open(f"{work}/{country}.pkl", "rb") as file:
            routes, more_ways, more_nodes, more_tags = pickle.load(file)
        # An extract can cut a route at the border, so a neighbour may know more of it.
        everything.update(routes)
        ways.update(more_ways)
        nodes.update(more_nodes)
        way_tags.update(more_tags)
        listed[country] = list(routes)


def members(route, above=()):
    """The ways of a route and its parts. None stands for a part that is missing."""
    if route not in everything or route in above:
        return [None]
    _, own, parts = everything[route]
    return own + [way for part in parts for way in members(part, (*above, route))]


def place(route):
    """Neighbours follow each other, so that the same terrain is read only once."""
    for way in members(route):
        for node in ways.get(way, ()):
            if node in nodes:
                x, y = project(*nodes[node], 2 ** DEM_ZOOM)
                return int(x) // 4, int(y) // 4, int(x), route
    return 0, 0, 0, route


for country in countries:
    details, on_way = [], collections.defaultdict(list)
    looks = []
    for route in sorted(listed[country], key=place):
        tags = everything[route][0]
        shown = look(tags)
        if not shown:
            continue
        all_ways = list(dict.fromkeys(members(route)))
        known = [way for way in all_ways if way in ways]
        lines, lengths = [], []
        for way in known:
            points = [nodes[node] for node in ways[way] if node in nodes]
            if len(points) > 1:
                lines.append(LineString(points))
                lengths.append((way, float(lengths_of(points).sum())))
        total = sum(length for _, length in lengths)
        if total < 50:
            continue
        index = len(details)
        detail = {"i": route, "c": shown[0]}
        for key, tag in (("m", None), ("name", "name"), ("op", "operator"), ("ref", "ref")):
            value = shown[1] if tag is None else tags.get(tag)
            if value:
                detail[key] = value
        grades = [SAC.index(way_tags[way]["sac_scale"]) for way, _ in lengths if way_tags[way].get("sac_scale") in SAC]
        if grades:
            detail["sac"] = max(grades) + 1
        surfaced = sum(length for way, length in lengths if "surface" in way_tags[way])
        if surfaced / total > 0.6:
            paved = sum(length for way, length in lengths if way_tags[way].get("surface") in PAVED)
            detail["paved"] = round(100 * paved / surfaced)
        closed = sum(length for way, length in lengths if way_tags[way].get("bicycle") in ("no", "dismount"))
        if closed / total > 0.05:
            detail["nobike"] = round(100 * closed / total)
        if len(known) == len(all_ways):
            detail["km"] = round(total / 1000, 1)
            course = main_course(lines)
            if course:
                detail.update(relief(course))
        detail["t"] = tiles_of(lines)
        details.append(detail)
        looks.append((shown, MIN_ZOOM.get(tags.get("network"), LOCAL_MIN_ZOOM)))
        for way in known:
            on_way[way].append(index)

    groups = collections.defaultdict(list)
    for way, here in on_way.items():
        points = [nodes[node] for node in ways[way] if node in nodes]
        if len(points) > 1:
            groups[tuple(here)].append(LineString(points))
    with open(f"{work}/{country}.ndjson", "w") as file:
        for here, lines in groups.items():
            merged = linemerge(MultiLineString(lines)) if len(lines) > 1 else lines[0]
            colors = [color for color in COLORS if any(looks[i][0][0] == color for i in here)]
            marks = list(dict.fromkeys(looks[i][0][1] for i in sorted(here, key=lambda i: looks[i][1]) if looks[i][0][1]))
            zoom = min(looks[i][1] for i in here)
            for line in getattr(merged, "geoms", [merged]):
                coordinates = [list(point) for point in line.coords]
                # One direction for all, so that trails side by side don't swap places.
                if coordinates[0] > coordinates[-1]:
                    coordinates.reverse()
                for slot, color in enumerate(colors):
                    properties = {"c": color, "s": slot - (len(colors) - 1) / 2,
                                  "r": "|" + "|".join(str(i) for i in here if looks[i][0][0] == color) + "|"}
                    if slot == 0 and marks:
                        properties["m"] = "\n".join(marks[:MAX_MARKS])
                    file.write(json.dumps({
                        "type": "Feature", "tippecanoe": {"minzoom": zoom}, "properties": properties,
                        "geometry": {"type": "LineString", "coordinates": coordinates}}, ensure_ascii=False) + "\n")
    data = json.dumps(details, ensure_ascii=False, separators=(",", ":")).encode()
    with open(f"{work}/{country}.json.gz", "wb") as file:
        file.write(gzip.compress(data, 9, mtime=0))
    print(country, len(details), "routes,", sum("up" in d for d in details), "with climb,",
          sum("km" in d for d in details), "with length, details", os.path.getsize(f"{work}/{country}.json.gz") // 1024, "KB")
