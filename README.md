# Hyderabad Roam

A local, third-person motorcycle free ride built with TypeScript, Vite and Three.js. The game serves its map and art from this project and runs without an internet connection after the one-time npm install.

## Slice the OSM data

Use Node.js 20.19+ or 22.12+.

```powershell
npm.cmd ci
npm.cmd run build:chunks
```

The slicer looks for `data-raw/southern-zone-latest.osm.pbf` first. If that file is absent, it accepts a single dated extract such as `data-raw/southern-zone-261201.osm.pbf`. Pass an explicit input path with `npm.cmd run build:chunks -- ./data-raw/my-extract.osm.pbf`.

The slicer streams the PBF in blocks and retains projected nodes within latitude 17.25–17.56 and longitude 78.25–78.62. It expects the usual Geofabrik ordering of nodes, ways and relations. It joins complete OSM multipolygon rings and their holes, then clips the geometry to 1 km squares. Ways along the coverage edge retain connected in-bounds segments. Closed footprints with missing off-map vertices are omitted.

`public/chunks/manifest.json` indexes the available tiles. `overview.json` contains the city map's main roads and lakes. Each tile uses local metre coordinates with X east and Z south. Tile `0_0` begins at 17.3850° N, 78.4867° E. The raw extract and generated tiles are ignored by Git. Run `npm.cmd run build:routes` or `npm.cmd run build:flyovers` to regenerate the routing graph or flyover profiles from existing tiles without reading the PBF again. The dev and production build commands generate these assets when needed.

## Ride

```powershell
npm.cmd run dev
```

Open the local URL printed by Vite. Use **W** to accelerate, **A/D** to steer, **S** or **Space** to brake, **R** to reset onto the nearest drivable road, and **M** to open the map. Arrow keys also work. Click the map or a pin to set a waypoint. Triple-click a map location to spawn on its nearest drivable road and close the map. Scroll to zoom and drag to pan. Choose a destination from the **Fast travel** list to teleport. Press **X** or use a clear button to remove the route.

Press **V** to switch between the **Street Bike** and **Fast Commuter Bike** without stopping. Hold **Shift** or **E** while accelerating on pavement to boost the commuter. The paved-road limits are approximately 130 km/h, 252 km/h, and 346 km/h in boosted commuter mode. Both bikes slow down off-road.

Press **T** to cycle through **Daylight**, **Golden Sunset**, and **Hyderabad Night**. The **Graphics** selector controls shadow-map resolution, render scale, and tree density. The renderer also adjusts scale within each tier. Night brings on the bike's headlight, warm streetlamp pools, and illuminated shopfronts. Lake and river reflections use the changing sky and light, with procedural ripples.

Tiles include named buildings, shops, food venues, malls, hospitals, and cinemas from the local OpenStreetMap extract. The HUD identifies a nearby place as you ride. The game places signboards on inferred building frontages or at suitable roadside spots, with Telugu names where the extract includes them. The RTC X Roads fast-travel stop starts by the Sandhya 70mm marquee.

`npm.cmd run build` type-checks and produces a static copy in `dist/`. Use `npm.cmd run preview` to serve that copy locally. The 3D world loads the surrounding 3×3 grid as you ride, with separate lightweight silhouettes for distant flyovers. Building heights use OSM data where available and procedural estimates elsewhere. Ground elevation is flat. Flyover ramps and heights are inferred from connected elevated roads in the tile data. The bike collides with flyover parapets and raised arterial medians. Other scenery remains free-roam.

The route worker runs A* on the local road segments and refreshes the route when you ride off it. The minimap expands from a 540 m to a 1.48 km view across at top speed and leads in the direction of travel. A dashed connector marks the last stretch from the road to a waypoint placed off-road. The tile format lacks one-way and turn-restriction data, so in-game routing treats drivable segments as bidirectional.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License. Metro placements use station nodes from the local OSM extract. Landmark and destination references include [Charminar](https://www.wikidata.org/wiki/Q1771696), [Golconda Fort's Bala Hissar Gate](https://commons.wikimedia.org/wiki/File:Golconda_Fort_-_50_-_Bala_Hissar_Gate.jpg), [Durgam Cheruvu Bridge](https://www.openstreetmap.org/way/761604461), [the Hussain Sagar Buddha statue](https://www.openstreetmap.org/way/211408794), [Tank Bund](https://openjicareport.jica.go.jp/pdf/12150389.pdf#page=334), [Secunderabad Junction](https://www.wikidata.org/wiki/Q7444810), and [the Shamshabad ORR exit](https://www.openstreetmap.org/node/2180951824).
