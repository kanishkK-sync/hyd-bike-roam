import { addUrbanDetails } from './urban-details';
import { Group, InstancedMesh, Mesh } from 'three';
import { chunkSize, tileIndex, tileKey } from './geography.mjs';
import { chunkUrl, isRidable, roadWidth, type Chunk, type LineFeature, type NamedPlace } from './chunk';
import { buildChunk, GeometryBatch } from './geometry';
import { addLandmarks } from './landmarks';
import { addStreetFixtures } from './street-fixtures';
import { Streetscape } from './streetscape';
import { BarrierGrid, type BarrierHit } from './barriers';
import { createDeckShell, type DeckIndex, type DeckSample } from './flyovers';
import { addPlaceSigns, type PlaceSignLayer } from './place-signs';
import { clearBuildingFootprints, roadClearanceVersion } from './road-clearance.mjs';
import type { StreetlightPlacement } from './medians';

interface Tile {
  group: Group;
  data: Chunk;
  decks: Map<number, DeckSample[]>;
  barriers: BarrierGrid;
  streets: Streetscape;
  fixtureDensity: (value: number) => void;
  signs?: PlaceSignLayer;
  urban: ReturnType<typeof addUrbanDetails>;
}

export interface RoadHit {
  x: number;
  z: number;
  heading: number;
  elevation: number;
  distance: number;
  width: number;
  road: LineFeature;
}

function tileDistance(x: number, z: number, tileX: number, tileZ: number) {
  const px = x - tileX * chunkSize;
  const pz = z - tileZ * chunkSize;
  return Math.hypot(Math.max(0, -px, px - chunkSize), Math.max(0, -pz, pz - chunkSize));
}

function scanRoads(data: Chunk, x: number, z: number, limit: number, decks: Map<number, DeckSample[]>,
  rideElevation?: number, streets?: Streetscape) {
  const worldX = data.x * chunkSize;
  const worldZ = data.z * chunkSize;
  const px = x - worldX;
  const pz = z - worldZ;
  let best = limit;
  let hit: RoadHit | undefined;
  for (const [i, road] of data.roads.entries()) {
    if (!isRidable(road)) continue;
    const points = decks.get(i) ?? road.points;
    for (let j = 1; j < points.length; j++) {
      const [ax, az, ay = road.elevation ?? 0] = points[j - 1];
      const [bx, bz, by = road.elevation ?? 0] = points[j];
      if (Math.max(0, Math.min(ax, bx) - px, px - Math.max(ax, bx)) ** 2
        + Math.max(0, Math.min(az, bz) - pz, pz - Math.max(az, bz)) ** 2 >= best) continue;
      const dx = bx - ax;
      const dz = bz - az;
      const length = dx * dx + dz * dz;
      if (!length) continue;
      const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / length));
      const rx = ax + t * dx;
      const rz = az + t * dz;
      const elevation = ay + (by - ay) * t;
      const heightPreference = rideElevation === undefined ? 0 : Math.min(16, Math.abs(elevation - rideElevation) * 1.6);
      const squared = (rx - px) ** 2 + (rz - pz) ** 2;
      const score = squared + heightPreference ** 2;
      if (score >= best) continue;
      best = score;
      hit = {
        x: rx + worldX, z: rz + worldZ, heading: Math.atan2(dx, dz), elevation,
        distance: Math.sqrt(squared), width: streets?.carriageway(road).width ?? roadWidth(road), road,
      };
    }
  }
  return { best, hit };
}

async function getChunk(key: string, signal?: AbortSignal): Promise<Chunk> {
  const response = await fetch(chunkUrl(key), { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export class ChunkStreamer {
  private readonly active = new Map<string, Tile>();
  private readonly pending = new Map<string, { controller: AbortController; work: Promise<void> }>();
  private readonly index: Set<string>;
  private readonly failed = new Map<string, number>();
  private wanted = new Set<string>();
  private buildQueue = Promise.resolve();
  private readonly shells = new Map<string, Group>();
  private propDensity = 0.75;

  private constructor(private readonly world: Group, tiles: string[], private readonly flyovers: DeckIndex) {
    this.index = new Set(tiles);
  }

  static async create(world: Group) {
    const [response, profiles] = await Promise.all([fetch(chunkUrl('manifest')), fetch(chunkUrl('flyovers'))]);
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      throw new Error('Run npm run build:chunks to generate the Hyderabad map.');
    }
    const manifest = await response.json();
    if (manifest.version !== 1 || manifest.chunkSize !== chunkSize || !Array.isArray(manifest.tiles)) {
      throw new Error('Rebuild the Hyderabad chunks to update the map format.');
    }
    if (!profiles.ok || !profiles.headers.get('content-type')?.includes('json')) {
      throw new Error('Run npm run build:flyovers to generate the local flyover profiles.');
    }
    const { tiles } = await profiles.json() as { tiles: DeckIndex };
    return new ChunkStreamer(world, manifest.tiles, tiles);
  }

  update(x: number, z: number) {
    const centerX = tileIndex(x);
    const centerZ = tileIndex(z);
    const grid = [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];
    this.wanted = new Set(grid.map(([dx, dz]) => tileKey(centerX + dx, centerZ + dz)).filter(key => this.index.has(key)));
    for (const [key, request] of this.pending) {
      if (!this.wanted.has(key)) {
        this.pending.delete(key);
        request.controller.abort();
      }
    }
    for (const key of this.active.keys()) {
      if (!this.wanted.has(key)) this.release(key);
    }
    for (const key of this.wanted) {
      if (!this.active.has(key) && !this.pending.has(key) && (this.failed.get(key) ?? 0) < performance.now()) {
        this.load(key);
      }
    }
    this.syncHorizon(centerX, centerZ);
  }

  private syncHorizon(centerX: number, centerZ: number) {
    for (const [key, group] of this.shells) {
      if (Math.max(Math.abs(group.position.x / chunkSize - centerX), Math.abs(group.position.z / chunkSize - centerZ)) > 2) {
        this.disposeGroup(group);
        this.shells.delete(key);
      } else {
        group.visible = !this.active.has(key);
      }
    }
    for (let x = centerX - 2; x <= centerX + 2; x++) {
      for (let z = centerZ - 2; z <= centerZ + 2; z++) {
        const key = tileKey(x, z);
        const records = this.flyovers[key];
        if (!records?.length || this.active.has(key) || this.shells.has(key)) continue;
        const group = new Group();
        group.name = `Flyover skyline ${key}`;
        group.position.set(x * chunkSize, 0, z * chunkSize);
        createDeckShell(records, new GeometryBatch(), group);
        this.world.add(group);
        this.shells.set(key, group);
      }
    }
  }

  private deckProfiles(key: string) {
    return new Map((this.flyovers[key] ?? []).map(([road, , samples]) => [road, samples]));
  }

  async settle() {
    await Promise.all([...this.pending.values()].map(request => request.work));
  }

  *loadedChunks(): Iterable<Chunk> {
    for (const { data } of this.active.values()) yield data;
  }

  setPropDensity(value: number) {
    this.propDensity = value;
    for (const { fixtureDensity, urban } of this.active.values()) { fixtureDensity(value); urban.setDensity(value); }
  }

  private load(key: string) {
    const controller = new AbortController();
    const work = this.fetchTile(key, controller.signal).catch(error => {
      if (!controller.signal.aborted) {
        this.failed.set(key, performance.now() + 2500);
        console.error(`Could not load Hyderabad tile ${key}`, error);
      }
    }).finally(() => {
      if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
    });
    this.pending.set(key, { controller, work });
  }

  private async fetchTile(key: string, signal: AbortSignal) {
    const data = await getChunk(key, signal);
    if (data.roadClearance !== roadClearanceVersion && data.buildings.length) {
      const neighbors = [data];
      const requests = [];
      for (let x = data.x - 1; x <= data.x + 1; x++) {
        for (let z = data.z - 1; z <= data.z + 1; z++) {
          const adjacent = tileKey(x, z);
          if (adjacent !== key && this.index.has(adjacent)) {
            const cached = this.active.get(adjacent)?.data;
            requests.push(cached ?? getChunk(adjacent, signal));
          }
        }
      }
      neighbors.push(...await Promise.all(requests));
      if (signal.aborted) return;
      data.buildings = clearBuildingFootprints(data, neighbors);
    }
    const slot = this.buildQueue.then(async () => {
      if (!signal.aborted) await new Promise<number>(resolve => requestAnimationFrame(resolve));
    });
    this.buildQueue = slot;
    await slot;
    if (signal.aborted || !this.wanted.has(key)) return;
    const group = new Group();
    group.position.set(data.x * chunkSize, 0, data.z * chunkSize);
    group.name = key;
    const batch = new GeometryBatch();
    const streets = new Streetscape(data);
    const decks = this.deckProfiles(key);
    const barriers = new BarrierGrid();
    const medianLights: StreetlightPlacement[] = [];
    buildChunk(data, batch, streets, decks, barriers, medianLights);
    addLandmarks(batch, data, chunkSize);
    const signs = addPlaceSigns(data, streets, group);
    batch.finish(group);
    const fixtureDensity = addStreetFixtures(data, group, streets, this.propDensity, medianLights);
    const urban = addUrbanDetails(data, streets, group, this.propDensity);
    this.world.add(group);
    this.active.set(key, { group, data, streets, decks, barriers, fixtureDensity, signs, urban });
    const shell = this.shells.get(key);
    if (shell) shell.visible = false;
    this.failed.delete(key);
  }

  private release(key: string) {
    const tile = this.active.get(key);
    if (!tile) return;
    this.disposeGroup(tile.group);
    tile.signs?.dispose();
    tile.urban.dispose();
    this.active.delete(key);
  }

  updateSigns(x: number, z: number, range: number, night: number) {
    for (const { data, signs } of this.active.values()) {
      signs?.update(x - data.x * chunkSize, z - data.z * chunkSize, range, night);
    }
  }

  nearestPlace(x: number, z: number, heading: number): NamedPlace | undefined {
    let nearest: NamedPlace | undefined;
    let best = 86;
    const east = Math.sin(heading);
    const south = Math.cos(heading);
    for (const { data } of this.active.values()) {
      if (!data.places?.length || tileDistance(x, z, data.x, data.z) > 92) continue;
      const localX = x - data.x * chunkSize;
      const localZ = z - data.z * chunkSize;
      for (const place of data.places) {
        const dx = place.point[0] - localX;
        const dz = place.point[1] - localZ;
        const distance = Math.hypot(dx, dz);
        if (distance > 92) continue;
        const score = distance + (dx * east + dz * south < -7 ? 13 : 0)
          - (place.kind === 'cinema' || place.kind === 'mall' ? 7 : 0);
        if (score >= best) continue;
        best = score;
        nearest = place;
      }
    }
    return nearest;
  }

  private disposeGroup(group: Group) {
    group.removeFromParent();
    group.traverse(child => {
      if (child instanceof InstancedMesh) child.dispose();
      else if (child instanceof Mesh) child.geometry.dispose();
    });
  }

  dispose() {
    for (const request of this.pending.values()) request.controller.abort();
    this.pending.clear();
    for (const key of this.active.keys()) this.release(key);
    for (const group of this.shells.values()) this.disposeGroup(group);
    this.shells.clear();
  }

  nearestRoad(x: number, z: number, maxDistance = Infinity, rideElevation?: number): RoadHit | undefined {
    let closest: RoadHit | undefined;
    let best = maxDistance ** 2;
    for (const { data, decks, streets } of this.active.values()) {
      if (tileDistance(x, z, data.x, data.z) ** 2 >= best) continue;
      const found = scanRoads(data, x, z, best, decks, rideElevation, streets);
      if (found.hit) {
        closest = found.hit;
        best = found.best;
      }
    }
    return closest;
  }

  async findNearestRoad(x: number, z: number, elevation?: number) {
    let closest = this.nearestRoad(x, z, Infinity, elevation);
    let limit = closest?.distance ?? Infinity;
    const candidates = [...this.index].filter(key => !this.active.has(key)).map(key => {
      const [tileX, tileZ] = key.split('_').map(Number);
      return { key, distance: tileDistance(x, z, tileX, tileZ) };
    }).filter(({ distance }) => distance < limit).sort((a, b) => a.distance - b.distance);
    for (const { key, distance } of candidates) {
      if (distance >= limit) break;
      const data = this.active.get(key)?.data ?? await getChunk(key);
      const { hit } = scanRoads(data, x, z, limit ** 2, this.deckProfiles(key), elevation);
      if (hit) {
        closest = hit;
        limit = hit.distance;
      }
    }
    return closest;
  }

  sweep(x: number, z: number, elevation: number, dx: number, dz: number) {
    let closest: BarrierHit | undefined;
    for (let tx = tileIndex(Math.min(x, x + dx) - 1); tx <= tileIndex(Math.max(x, x + dx) + 1); tx++) {
      for (let tz = tileIndex(Math.min(z, z + dz) - 1); tz <= tileIndex(Math.max(z, z + dz) + 1); tz++) {
        const hit = this.active.get(tileKey(tx, tz))?.barriers.sweep(
          x - tx * chunkSize, z - tz * chunkSize, elevation, dx, dz, closest?.t,
        );
        if (hit) closest = hit;
      }
    }
    return closest;
  }

  lanePosition(hit: RoadHit, heading: number): RoadHit {
    const occupied = (x: number, z: number) => {
      for (let tx = tileIndex(x - 1); tx <= tileIndex(x + 1); tx++) {
        for (let tz = tileIndex(z - 1); tz <= tileIndex(z + 1); tz++) {
          if (this.active.get(tileKey(tx, tz))?.barriers.occupied(x - tx * chunkSize, z - tz * chunkSize, hit.elevation)) return true;
        }
      }
      return false;
    };
    if (!occupied(hit.x, hit.z)) return hit;
    for (const side of [1, -1]) {
      const x = hit.x + Math.cos(heading) * 1.75 * side;
      const z = hit.z - Math.sin(heading) * 1.75 * side;
      if (!occupied(x, z)) return { ...hit, x, z };
    }
    return hit;
  }
}
