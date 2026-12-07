import polygonClipping from 'polygon-clipping';
import { chunkSize } from './geography.mjs';
import { roadEdge, roadWidth } from './road-classes.mjs';

export const roadClearanceVersion = 1;
const cellSize = 32;
const capSteps = 6;
const cell = value => Math.floor(value / cellSize);
const key = (x, z) => x * 128 + z;
const round = value => Math.round(value * 100) / 100;

/** @typedef {[number, number]} Point */
/** @typedef {{class: string, elevation?: number, points: Point[]}} Road */
/** @typedef {{x: number, z: number, roads: Road[]}} RoadTile */

// The circumscribed caps cover the full ribbon even where its edges turn at a join.
function capsule(ax, az, bx, bz, radius) {
  const angle = Math.atan2(bz - az, bx - ax);
  const outer = radius / Math.cos(Math.PI / (capSteps * 2));
  const ring = [];
  for (const [x, z, direction] of [[bx, bz, angle], [ax, az, angle + Math.PI]]) {
    for (let i = 0; i < capSteps; i++) {
      const heading = direction + (i + 0.5) * Math.PI / capSteps - Math.PI / 2;
      ring.push([x + Math.cos(heading) * outer, z + Math.sin(heading) * outer]);
    }
  }
  ring.push(ring[0]);
  return [ring];
}

/** @param {RoadTile} tile @param {Iterable<RoadTile>} neighbors */
export function indexRoadCorridors(tile, neighbors) {
  const index = new Map();
  for (const source of neighbors) {
    const offsetX = (source.x - tile.x) * chunkSize;
    const offsetZ = (source.z - tile.z) * chunkSize;
    for (const road of source.roads) {
      const radius = roadWidth(road) / 2 + roadEdge(road) + 0.92;
      const reach = radius / Math.cos(Math.PI / (capSteps * 2));
      for (let i = 1; i < road.points.length; i++) {
        const [x, z] = road.points[i - 1];
        const [nextX, nextZ] = road.points[i];
        if (x === nextX && z === nextZ) continue;
        const ax = x + offsetX, az = z + offsetZ, bx = nextX + offsetX, bz = nextZ + offsetZ;
        const minX = Math.min(ax, bx) - reach, minZ = Math.min(az, bz) - reach;
        const maxX = Math.max(ax, bx) + reach, maxZ = Math.max(az, bz) + reach;
        if (minX > chunkSize || minZ > chunkSize || maxX < 0 || maxZ < 0) continue;
        const segment = { minX, minZ, maxX, maxZ, ax, az, bx, bz, radius, polygon: undefined };
        for (let cx = cell(Math.max(0, minX)); cx <= cell(Math.min(chunkSize, maxX)); cx++) {
          for (let cz = cell(Math.max(0, minZ)); cz <= cell(Math.min(chunkSize, maxZ)); cz++) {
            const bucket = key(cx, cz);
            if (!index.has(bucket)) index.set(bucket, []);
            index.get(bucket).push(segment);
          }
        }
      }
    }
  }
  return (/** @type {Point[][]} */ rings) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, z] of rings[0]) {
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
    }
    const intersecting = new Set();
    for (let x = cell(minX); x <= cell(maxX); x++) {
      for (let z = cell(minZ); z <= cell(maxZ); z++) {
        for (const segment of index.get(key(x, z)) ?? []) {
          if (segment.minX <= maxX && segment.maxX >= minX && segment.minZ <= maxZ && segment.maxZ >= minZ) {
            intersecting.add(segment);
          }
        }
      }
    }
    if (!intersecting.size) return [rings];
    const corridors = [...intersecting].map(segment => segment.polygon ??=
      capsule(segment.ax, segment.az, segment.bx, segment.bz, segment.radius));
    let clipped;
    try {
      clipped = polygonClipping.difference(rings, ...corridors);
    } catch {
      // Retry independently when several overlapping junction buffers create a degenerate sweep.
      clipped = [rings];
      for (const corridor of corridors) {
        if (!clipped.length) break;
        clipped = polygonClipping.difference(clipped, corridor);
      }
    }
    return clipped.map(polygon => polygon.map(ring =>
      ring.map(([x, z]) => [round(x), round(z)])));
  };
}

/** @template {{rings: Point[][]}} Building @param {RoadTile & {buildings: Building[]}} tile @param {Iterable<RoadTile>} neighbors */
export function clearBuildingFootprints(tile, neighbors, onInvalid = error => { throw error; }) {
  const subtract = indexRoadCorridors(tile, neighbors);
  return tile.buildings.flatMap(building => {
    try {
      return subtract(building.rings).map(rings => rings === building.rings ? building : { ...building, rings });
    } catch (error) {
      onInvalid(error);
      return [];
    }
  });
}
