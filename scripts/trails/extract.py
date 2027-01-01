"""Reads the hiking routes from an OpenStreetMap extract that osmium has already filtered."""
import collections
import pickle
import sys

import osmium

WAY_TAGS = ("sac_scale", "surface", "bicycle")
source, target = sys.argv[1:]

routes = {}
for relation in osmium.FileProcessor(source, osmium.osm.RELATION):
    if {"hiking", "foot", "walking"} & set(relation.tags.get("route", "").split(";")):
        ways = [m.ref for m in relation.members if m.type == "w"]
        parts = [m.ref for m in relation.members if m.type == "r"]
        routes[relation.id] = (dict(relation.tags), ways, parts)

wanted = {way for _, ways, _ in routes.values() for way in ways}
ways, way_tags = {}, {}
for way in osmium.FileProcessor(source, osmium.osm.WAY).with_filter(osmium.filter.IdFilter(wanted)):
    ways[way.id] = [node.ref for node in way.nodes]
    way_tags[way.id] = {key: way.tags[key] for key in WAY_TAGS if key in way.tags}

wanted = {node for nodes in ways.values() for node in nodes}
nodes = {}
for node in osmium.FileProcessor(source, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(wanted)):
    nodes[node.id] = (round(node.lon, 6), round(node.lat, 6))

with open(target, "wb") as file:
    pickle.dump((routes, ways, nodes, way_tags), file)
print(source, len(routes), "routes")
