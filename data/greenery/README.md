# Greenery data (zone `ucla`)

| File | What | Source of truth |
|---|---|---|
| `species.json` | 87 species/forms: botanical name, generator `form`, leaf type, mature height/spread, abundance, palette, where on campus, sources, matchers for the two datasets, `modelPriority` | `tools/greenery/make_species.py` |
| `placement.json` | Placement rules: landmark plantings (each traced to a campus-DB record), street-tree and DB-pin layers, OSM tag rules, zone species mixes, hedges, shrub beds, wall vines, turf rules and lawn edges | `tools/greenery/make_placement.py` |
| `sources/campus_plants.csv` | UCLA Mathias Botanical Garden campus plants database: 1,559 records with hand-placed lat/lon pins (~10–30 m) and size/location notes. Records are plantings, not individual trees, and capped at about 6 per taxon. | botgard.ucla.edu campus-plants-map-view (Wayback snapshot 2026-03-05) |
| `sources/la_street_trees.csv` | City of LA street-tree inventory clipped to the zone bbox: 1,924 live trees, exact points, common names. Covers city streets only, not the campus interior. | StreetsLA / TreeKeeper WFS (URL in `species.json` → `sources.la-street-trees`) |

Regenerate: `python3 tools/greenery/make_species.py && python3 tools/greenery/make_placement.py`.
Review map: `python3 tools/greenery/make_placement.py /tmp/ov.svg -1106 -884 0.9 && python3 tools/greenery/preview_map.py /tmp/map.svg -1106 645 -884 1216 0.9 /tmp/ov.svg`, then rasterise it in a browser.

Placement precedence, first match wins:
1. Plantings
2. Street trees
3. Campus-DB pins (each spawns its tree and acts as an anchor for nearby points)
4. OSM tag rules
5. Zone mix and scatter

`placement.json` uses WGS84 throughout. The OSM pipeline converts it to zone metres.
