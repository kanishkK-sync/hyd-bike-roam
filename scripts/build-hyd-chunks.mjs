import { corridorAt, metroStations } from '../src/game/metro-network.mjs';
import { createReadStream } from 'node:fs';
import { access, mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import parsePbf from 'osm-pbf-parser';
import polygonClipping from 'polygon-clipping';
import { bounds, chunkSize, origin, project, tileIndex, tileKey, worldBounds } from '../src/game/geography.mjs';
import { clearBuildingFootprints, roadClearanceVersion } from '../src/game/road-clearance.mjs';

const root = new URL('../', import.meta.url);
const raw = new URL('data-raw/', root);
const output = new URL('public/chunks/', root);
const mainRoad = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;
const railClasses = new Set(['light_rail', 'subway', 'monorail', 'rail']);
const tiles = new Map();
const nodes = new Map();
const ways = new Map();
const relationAreas = new Map();
const namedPlaces = [];
const transit = [];
const placeRelations = new Set();
const counts = { nodes: 0, roads: 0, metro: 0, water: 0, parks: 0, buildings: 0, invalidAreas: 0 };

async function inputPath(argument) {
  if (argument) return resolve(argument);
  const preferred = new URL('southern-zone-latest.osm.pbf', raw);
  try {
    await access(preferred);
    return preferred;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const matches = (await readdir(raw)).filter(name => /^southern-zone-\d+\.osm\.pbf$/i.test(name));
    if (matches.length === 1) return new URL(matches[0], raw);
    throw new Error('Pass the input path: npm run build:chunks -- ./data-raw/<file>.osm.pbf');
  }
}

function getTile(x, z) {
  const key = tileKey(x, z);
  if (!tiles.has(key)) {
    tiles.set(key, { x, z, roads: [], metro: [], water: [], parks: [], buildings: [] });
  }
  return tiles.get(key);
}

function areaKind(tags) {
  if (tags.building && tags.building !== 'no') return 'buildings';
  if (tags.natural === 'water' || tags.natural === 'wetland' || tags.landuse === 'reservoir'
    || tags.waterway === 'riverbank' || tags.waterway === 'dock' || tags.water) return 'water';
  if (['park', 'garden', 'nature_reserve', 'recreation_ground', 'pitch', 'playground'].includes(tags.leisure)
    || ['grass', 'recreation_ground', 'village_green', 'forest'].includes(tags.landuse)) return 'parks';
}

function elevation(tags) {
  const layer = Number(tags.layer);
  return tags.bridge === 'yes' || tags.bridge === 'viaduct' || layer > 0
    ? 5 + 3 * Math.max(0, Number.isFinite(layer) ? layer : 0)
    : 0;
}

function buildingHeight(tags) {
  const tagged = /^\s*(\d+(?:\.\d+)?)\s*(m|ft|')?\s*$/.exec(tags.height ?? '');
  const levels = Number(tags['building:levels']);
  const height = tagged ? Number(tagged[1]) * (tagged[2] === 'ft' || tagged[2] === "'" ? 0.3048 : 1) : levels * 3.2;
  return Math.min(250, height > 0 ? height : 5.5);
}

const round = value => Math.round(value * 100) / 100;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const local = (point, x, z) => [round(point[0] - x * chunkSize), round(point[1] - z * chunkSize)];

function addLine(kind, properties, positions) {
  let last;
  let lastKey;
  for (let i = 1; i < positions.length; i++) {
    const start = positions[i - 1];
    const end = positions[i];
    if (!start || !end) {
      last = undefined;
      continue;
    }
    if (same(start, end)) continue;

    const cuts = [0, 1];
    for (let axis = 0; axis < 2; axis++) {
      const low = Math.min(start[axis], end[axis]);
      const high = Math.max(start[axis], end[axis]);
      for (let border = (tileIndex(low) + 1) * chunkSize; border < high; border += chunkSize) {
        cuts.push((border - start[axis]) / (end[axis] - start[axis]));
      }
    }
    cuts.sort((a, b) => a - b);
    const pointAt = t => [
      start[0] + t * (end[0] - start[0]),
      start[1] + t * (end[1] - start[1]),
    ];
    for (let cut = 1; cut < cuts.length; cut++) {
      const a = cuts[cut - 1];
      const b = cuts[cut];
      if (b - a < 1e-10) continue;
      const middle = pointAt((a + b) / 2);
      const x = tileIndex(middle[0]);
      const z = tileIndex(middle[1]);
      const from = local(pointAt(a), x, z);
      const to = local(pointAt(b), x, z);
      if (same(from, to)) continue;
      const key = tileKey(x, z);
      if (!last || lastKey !== key || !same(last.at(-1), from)) {
        last = [from];
        lastKey = key;
        getTile(x, z)[kind].push({ ...properties, points: last });
      }
      last.push(to);
    }
  }
}

function addArea(kind, tags, rings) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of rings[0]) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  const properties = { name: tags.name ?? tags['name:en'] };
  if (kind === 'buildings') {
    properties.height = buildingHeight(tags);
    if (/^(commercial|retail|mall|supermarket|kiosk)$/.test(tags.building)
      || ['commercial', 'retail'].includes(tags.landuse) || tags.shop && !['no', 'vacant', 'closed'].includes(tags.shop)
      || placeTags(tags)?.kind === 'food') properties.commercial = true;
  }
  let emitted = false;
  for (let x = tileIndex(minX); x <= tileIndex(maxX); x++) {
    for (let z = tileIndex(minZ); z <= tileIndex(maxZ); z++) {
      const west = x * chunkSize;
      const north = z * chunkSize;
      const east = west + chunkSize;
      const south = north + chunkSize;
      let clipped;
      if (minX >= west && maxX <= east && minZ >= north && maxZ <= south) {
        clipped = [rings];
      } else {
        try {
          clipped = polygonClipping.intersection(rings, [[[west, north], [east, north], [east, south], [west, south], [west, north]]]);
        } catch {
          counts.invalidAreas++;
          continue;
        }
      }
      for (const polygon of clipped) {
        getTile(x, z)[kind].push({ ...properties, rings: polygon.map(ring => ring.map(point => local(point, x, z))) });
        emitted = true;
      }
    }
  }
  if (emitted) counts[kind]++;
  return emitted;
}

function joinRings(members) {
  const endpoints = new Map();
  const available = new Set(members);
  for (const member of members) {
    for (const node of [member.refs[0], member.refs.at(-1)]) {
      if (!endpoints.has(node)) endpoints.set(node, []);
      endpoints.get(node).push(member);
    }
  }
  const rings = [];
  for (const first of available) {
    available.delete(first);
    const refs = [...first.refs];
    const ids = [first.id];
    while (refs[0] !== refs.at(-1)) {
      const next = endpoints.get(refs.at(-1))?.find(member => available.has(member));
      if (!next) break;
      available.delete(next);
      ids.push(next.id);
      const oriented = next.refs[0] === refs.at(-1) ? next.refs : [...next.refs].reverse();
      for (let i = 1; i < oriented.length; i++) refs.push(oriented[i]);
    }
    if (refs.length >= 4 && refs[0] === refs.at(-1)) rings.push({ ids, points: refs.map(id => nodes.get(id)) });
  }
  return rings;
}

function contains(ring, [x, z]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = ring[i - 1];
    const [c, d] = ring[i];
    if ((b > z) !== (d > z) && x < a + (c - a) * (z - b) / (d - b)) inside = !inside;
  }
  return inside;
}

function placeTags(tags) {
  const name = (tags.name || tags['name:en'] || tags['name:te'] || '').replace(/\s+/g, ' ').trim();
  if (!name) return;
  const { amenity, building, shop } = tags;
  const kind = amenity === 'cinema' || building === 'cinema' ? 'cinema'
    : shop === 'mall' || building === 'mall' ? 'mall'
    : amenity === 'hospital' || tags.healthcare === 'hospital' || building === 'hospital' ? 'hospital'
    : ['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream'].includes(amenity) ? 'food'
    : (shop && !['no', 'vacant', 'disused', 'closed'].includes(shop)
      || /^(retail|kiosk|supermarket)$/.test(building)) ? 'shop'
    : building && building !== 'no' || tags['building:part'] || tags.office ? 'building' : undefined;
  if (!kind) return;
  const en = tags['name:en']?.trim();
  const te = tags['name:te']?.trim();
  return { kind, name, en: en && en !== name ? en : undefined, te: te && te !== name ? te : undefined };
}

function representative(rings) {
  const outer = rings[0];
  let north = Infinity;
  let south = -Infinity;
  for (const [, z] of outer) {
    north = Math.min(north, z);
    south = Math.max(south, z);
  }
  let best;
  let width = 0;
  for (const factor of [0.5, 0.29, 0.71, 0.14, 0.86]) {
    const z = north + (south - north) * factor;
    const crossings = [];
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const [ax, az] = ring[i - 1];
        const [bx, bz] = ring[i];
        if ((az > z) !== (bz > z)) crossings.push(ax + (bx - ax) * (z - az) / (bz - az));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 1; i < crossings.length; i += 2) {
      const span = crossings[i] - crossings[i - 1];
      if (span <= width) continue;
      width = span;
      best = [(crossings[i] + crossings[i - 1]) / 2, z];
    }
  }
  return best ?? outer[0];
}

function writePlaces() {
  const groups = new Map();
  const ranks = { building: 0, shop: 1, food: 1, cinema: 2, mall: 2, hospital: 2 };
  for (const { point, ...place } of namedPlaces) {
    const x = tileIndex(point[0]);
    const z = tileIndex(point[1]);
    const tile = tiles.get(tileKey(x, z));
    if (!tile) continue;
    const name = (place.en ?? place.name).normalize('NFKC').toLocaleLowerCase('en');
    const entries = groups.get(name) ?? [];
    const duplicate = entries.find(other => Math.hypot(point[0] - other.point[0], point[1] - other.point[1]) < 19);
    if (duplicate) {
      if (ranks[place.kind] > ranks[duplicate.entry.kind]) duplicate.entry.kind = place.kind;
      duplicate.entry.en ??= place.en;
      duplicate.entry.te ??= place.te;
      continue;
    }
    const entry = { ...place, point: local(point, x, z) };
    (tile.places ??= []).push(entry);
    entries.push({ point, entry });
    groups.set(name, entries);
  }
  counts.places = [...groups.values()].reduce((sum, entries) => sum + entries.length, 0);
}

function readRelation({ tags, members }) {
  if (tags.type !== 'multipolygon') return;
  const kind = areaKind(tags);
  const place = placeTags(tags);
  if (!kind && !place) return;
  const inner = [];
  const outer = [];
  for (const member of members) {
    if (member.type !== 'way' || !['', 'outer', 'inner'].includes(member.role)) continue;
    const way = ways.get(member.id);
    if (way) (member.role === 'inner' ? inner : outer).push(way);
  }
  const holes = joinRings(inner);
  const outerRings = joinRings(outer);
  let placeRings;
  for (const ring of outerRings) {
    const enclosed = holes.filter(hole => contains(ring.points, hole.points[0]));
    const rings = [ring.points, ...enclosed.map(hole => hole.points)];
    if (place && (!placeRings || ring.points.length > placeRings[0].length)) placeRings = rings;
    if (!kind || !addArea(kind, tags, rings)) continue;
    for (const id of [...ring.ids, ...enclosed.flatMap(hole => hole.ids)]) {
      if (!relationAreas.has(id)) relationAreas.set(id, new Set());
      relationAreas.get(id).add(kind);
    }
  }
  if (placeRings) {
    const label = members.find(member => member.type === 'node' && member.role === 'label');
    const point = (label && nodes.get(label.id)) || representative(placeRings);
    namedPlaces.push({ ...place, point });
    for (const ring of outerRings) for (const id of ring.ids) {
      const tags = ways.get(id)?.tags;
      if (tags && placeTags(tags)?.name === place.name) placeRelations.add(id);
    }
  }
}

function readWay({ id, tags, refs }) {
  if (refs.length < 2 || !refs.some(ref => nodes.has(ref))) return;
  const points = refs.map(ref => nodes.get(ref));
  if (points.every(Boolean)) ways.set(id, { id, refs, tags });
  const name = tags['name:en'] ?? tags.name;
  const height = elevation(tags);
  if (tags.highway && tags.area !== 'yes') {
    const oneWay = /^(yes|1|true|-1)$/.test(tags.oneway) || !tags.oneway
      && (tags.junction === 'roundabout' || tags.highway === 'motorway');
    addLine('roads', { name, class: tags.highway, elevation: height, oneWay },
      tags.oneway === '-1' ? [...points].reverse() : points);
    counts.roads++;
  }
  const underground = (tags.tunnel && tags.tunnel !== 'no') || tags.location === 'underground'
    || Number(tags.layer) < 0;
  if (!underground && (['light_rail', 'subway', 'monorail'].includes(tags.railway)
    || (height && railClasses.has(tags.railway)))) {
    addLine('metro', { name, class: tags.railway, line: corridorAt(points.find(Boolean)), elevation: height || 8 }, points);
    counts.metro++;
  }
  if (tags.waterway && !areaKind(tags) && tags.tunnel !== 'culvert') {
    addLine('water', { name, class: tags.waterway }, points);
  }
}

async function main() {
  const input = await inputPath(process.argv[2]);
  console.log(`Reading ${input instanceof URL ? input.pathname.split('/').at(-1) : input}`);
  let phase = 'node';
  await pipeline(createReadStream(input), parsePbf(), new Writable({
    objectMode: true,
    write(batch, _encoding, done) {
      try {
        for (const item of batch) {
          if (item.type === 'node') {
            if (phase !== 'node') throw new Error('The PBF must be ordered with nodes before ways.');
            if (item.lat < bounds.south || item.lat > bounds.north
              || item.lon < bounds.west || item.lon > bounds.east) continue;
            const point = project(item.lat, item.lon);
            nodes.set(item.id, point);
            const tags = item.tags ?? {};
            if (tags.highway === 'bus_stop' || ['station', 'halt'].includes(tags.railway)) {
              transit.push({ kind: tags.highway === 'bus_stop' ? 'bus' : 'metro',
                name: tags.name, en: tags['name:en'], te: tags['name:te'], point,
                metro: tags.station === 'subway' || tags.subway === 'yes' || tags.light_rail === 'yes' });
            }
            const place = placeTags(tags);
            if (place) namedPlaces.push({ ...place, point });
          } else if (item.type === 'way') {
            if (phase === 'relation') throw new Error('The PBF must be ordered with ways before relations.');
            phase = 'way';
            readWay(item);
          } else if (item.type === 'relation') {
            phase = 'relation';
            readRelation(item);
          }
        }
        done();
      } catch (error) {
        done(error);
      }
    },
  }));

  if (!nodes.size) throw new Error('The input contains no nodes within the Hyderabad bounds.');
  counts.nodes = nodes.size;
  for (const { id, refs, tags } of ways.values()) {
    if (refs.length < 4 || refs[0] !== refs.at(-1) || tags.area === 'no') continue;
    const kind = areaKind(tags);
    const place = placeRelations.has(id) ? undefined : placeTags(tags);
    if (!kind && !place) continue;
    const rings = [refs.map(ref => nodes.get(ref))];
    if (kind && !relationAreas.get(id)?.has(kind)) addArea(kind, tags, rings);
    if (place) namedPlaces.push({ ...place, point: representative(rings) });
  }
  writePlaces();
  let stationCount = 0, busCount = 0;
  for (const station of metroStations) {
    const tile = tiles.get(tileKey(tileIndex(station.point[0]), tileIndex(station.point[1])));
    if (!tile) continue;
    const candidates = transit.filter(p => p.kind === 'metro' && Math.hypot(p.point[0]-station.point[0],p.point[1]-station.point[1]) < 240);
    candidates.sort((a,b) => Math.hypot(a.point[0]-station.point[0],a.point[1]-station.point[1])-Math.hypot(b.point[0]-station.point[0],b.point[1]-station.point[1]));
    const source = candidates[0];
    const lines = [...new Set(metroStations.filter(other => other.name === station.name).map(other => other.line))];
    (tile.stations ??= []).push({ name: source?.name || station.name, en: source?.en, te: source?.te,
      line: station.line, lines, source: source ? 'osm' : 'catalogue', point: local(station.point,tile.x,tile.z) });
    stationCount++;
  }
  for (const stop of transit.filter(p => p.kind === 'bus')) {
    const tile = tiles.get(tileKey(tileIndex(stop.point[0]),tileIndex(stop.point[1])));
    if (!tile) continue;
    (tile.busStops ??= []).push({ name: stop.name, en: stop.en, te: stop.te, point: local(stop.point,tile.x,tile.z) });
    busCount++;
  }
  counts.stations = stationCount;
  counts.busStops = busCount;

  await mkdir(output, { recursive: true });
  const overview = { roads: [], water: [] };
  const tileNames = [];
  counts.streetClearancePieces = 0;
  counts.invalidBuildingClips = 0;
  for (const [key, tile] of tiles) {
    const neighbors = [];
    for (let x = tile.x - 1; x <= tile.x + 1; x++) {
      for (let z = tile.z - 1; z <= tile.z + 1; z++) {
        const source = tiles.get(tileKey(x, z));
        if (source) neighbors.push(source);
      }
    }
    if (tile.buildings.length) {
      tile.buildings = clearBuildingFootprints(tile, neighbors, () => counts.invalidBuildingClips++);
      counts.streetClearancePieces += tile.buildings.length;
    }
    tile.roadClearance = roadClearanceVersion;
    for (const road of tile.roads) {
      if (mainRoad.test(road.class)) overview.roads.push(road.points.map(([x, z]) => [Math.round(x + tile.x * chunkSize), Math.round(z + tile.z * chunkSize)]));
    }
    for (const water of tile.water) {
      if (water.rings && (water.name || water.rings[0].length > 15)) {
        overview.water.push(water.rings.map(ring => ring.map(([x, z]) => [Math.round(x + tile.x * chunkSize), Math.round(z + tile.z * chunkSize)])));
      }
    }
    tileNames.push(key);
    await writeJson(`${key}.json`, tile);
  }
  await writeJson('overview.json', overview);
  await writeJson('manifest.json', { version: 1, origin, bounds, worldBounds, chunkSize, tiles: tileNames.sort(), counts });
  console.log(`Wrote ${tiles.size.toLocaleString()} chunks to public/chunks/.`);
  console.table(counts);
}

async function writeJson(name, data) {
  const destination = new URL(name, output);
  const temporary = new URL(join('.', `${name}.tmp`).replaceAll('\\', '/'), output);
  await writeFile(temporary, JSON.stringify(data));
  await rename(temporary, destination);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
