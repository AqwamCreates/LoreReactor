# Regenerates the city-to-timezone table from GeoNames data (CC BY 4.0).
# Usage: pip install geonamescache (MIT), then: python scripts/build_city_timezones.py
import json, math
import geonamescache

CELL_DEGREES = 0.25
cities = geonamescache.GeonamesCache(min_city_population=5000).get_cities().values()

# Keep the largest city of each timezone in every grid cell.
kept = {}
for city in sorted(cities, key=lambda c: (-c["population"], c["geonameid"])):
    if city["timezone"]:
        cell = (math.floor(city["latitude"] / CELL_DEGREES), math.floor(city["longitude"] / CELL_DEGREES))
        kept.setdefault((cell, city["timezone"]), city)

zones = sorted({zone for _, zone in kept})
index = {zone: i for i, zone in enumerate(zones)}
points = []
for (_, zone), city in kept.items():
    points += [round(city["latitude"] * 100), round(city["longitude"] * 100), index[zone]]

with open("src/frontend_src/dictionaries/cityTimezones.json", "w", encoding="utf-8") as handle:
    json.dump({"source": "GeoNames (https://www.geonames.org), CC BY 4.0", "zones": zones, "points": points},
              handle, separators=(",", ":"))
print(len(kept), "cities,", len(zones), "timezones")
