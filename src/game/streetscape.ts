import { isRidable, roadWidth, type AreaFeature, type Chunk, type LineFeature, type Point } from './chunk';
import { chunkSize } from './geography.mjs';
import { arterialClass } from './road-classes.mjs';

const step = 24;
const cell = (v: number) => Math.floor(v / step);
const key = (x: number, z: number) => x * 128 + z;

export function variation(x: number, z: number) {
  return (Math.imul(x | 0, 0x45d9f3b) ^ Math.imul(z | 0, 0x119de1f3)) >>> 0;
}

export function containsPoint(ring: Point[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

export function areaContains(area: AreaFeature, x: number, z: number) {
  return containsPoint(area.rings[0], x, z) && !area.rings.slice(1).some(ring => containsPoint(ring, x, z));
}

export function footprintBounds(ring: Point[]) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

interface Segment {
  road: LineFeature;
  a: Point;
  b: Point;
  lengthSquared: number;
}

interface Carriageway {
  width: number;
  innerSide: number;
  pair?: LineFeature;
  spacing?: number;
}

export class Streetscape {
  private readonly roads = new Map<number, Segment[]>();
  private readonly occupied = new Map<number, AreaFeature[]>();
  private readonly carriageways = new Map<LineFeature, Carriageway>();

  constructor(chunk: Chunk) {
    for (const area of [...chunk.buildings, ...chunk.water.filter((feature): feature is AreaFeature => 'rings' in feature)]) {
      const { minX, minZ, maxX, maxZ } = footprintBounds(area.rings[0]);
      this.index(this.occupied, area, minX, minZ, maxX, maxZ);
    }
    for (const road of chunk.roads) {
      if (road.elevation || !isRidable(road)) continue;
      for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1];
        const b = road.points[i];
        const lengthSquared = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
        if (!lengthSquared) continue;
        const segment = { road, a, b, lengthSquared };
        this.index(this.roads, segment, Math.min(a[0], b[0]), Math.min(a[1], b[1]),
          Math.max(a[0], b[0]), Math.max(a[1], b[1]));
      }
    }
    for (const road of chunk.roads) {
      if (road.elevation || road.oneWay === false || !arterialClass.test(road.class)) continue;
      const pair = this.detectPair(road);
      if (pair) this.carriageways.set(road, pair);
    }
  }

  carriageway(road: LineFeature): Carriageway {
    return this.carriageways.get(road) ?? { width: roadWidth(road), innerSide: 0 };
  }

  private detectPair(road: LineFeature): Carriageway | undefined {
    let length = 0;
    let headingX = 0;
    let headingZ = 0;
    let x = 0;
    let z = 0;
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1];
      const [bx, bz] = road.points[i];
      const gap = Math.hypot(bx - ax, bz - az);
      if (gap <= length) continue;
      length = gap;
      headingX = (bx - ax) / gap;
      headingZ = (bz - az) / gap;
      x = (ax + bx) / 2;
      z = (az + bz) / 2;
    }
    if (length < 12) return;
    let spacing = road.class === 'secondary' ? 14 : 17;
    let innerSide = 0;
    let pair: LineFeature | undefined;
    for (let i = cell(x - spacing); i <= cell(x + spacing); i++) {
      for (let j = cell(z - spacing); j <= cell(z + spacing); j++) {
        const list = this.roads.get(key(i, j));
        if (!list) continue;
        for (const { road: candidate, a, b, lengthSquared } of list) {
          if (candidate === road || candidate.oneWay === false || candidate.class !== road.class || (candidate.elevation ?? 0) !== (road.elevation ?? 0)
            || (candidate.name && road.name && candidate.name !== road.name)) continue;
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const dot = (dx * headingX + dz * headingZ) / Math.sqrt(lengthSquared);
          if (dot > -0.9) continue;
          const t = ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared;
          if (t < -0.08 || t > 1.08) continue;
          const across = (a[0] + t * dx - x) * headingZ - (a[1] + t * dz - z) * headingX;
          if (Math.abs(across) < 3.7 || Math.abs(across) >= spacing) continue;
          spacing = Math.abs(across);
          innerSide = Math.sign(across);
          pair = candidate;
        }
      }
    }
    if (innerSide) return { width: Math.min(roadWidth(road) / 2, Math.max(3.0, spacing - 1.25)), innerSide, pair, spacing };
  }

  private index<T>(map: Map<number, T[]>, value: T, minX: number, minZ: number, maxX: number, maxZ: number) {
    for (let x = cell(minX); x <= cell(maxX); x++) {
      for (let z = cell(minZ); z <= cell(maxZ); z++) {
        const id = key(x, z);
        const list = map.get(id);
        if (list) list.push(value);
        else map.set(id, [value]);
      }
    }
  }

  roadAt(x: number, z: number, radius: number, exclude?: LineFeature, pair?: LineFeature,
    allowed?: (road: LineFeature) => boolean) {
    let best = radius;
    let nearest: { road: LineFeature; clearance: number; x: number; z: number; heading: number } | undefined;
    const reach = radius + roadWidth({ class: 'motorway' }) / 2;
    for (let i = cell(x - reach); i <= cell(x + reach); i++) {
      for (let j = cell(z - reach); j <= cell(z + reach); j++) {
        const list = this.roads.get(key(i, j));
        if (!list) continue;
        for (const { road, a, b, lengthSquared } of list) {
          if (road === exclude || road === pair || (allowed && !allowed(road))) continue;
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared));
          const rx = a[0] + t * dx;
          const rz = a[1] + t * dz;
          const clearance = Math.hypot(x - rx, z - rz) - (this.carriageways.get(road)?.width ?? roadWidth(road)) / 2;
          if (clearance >= best) continue;
          best = clearance;
          nearest = { road, clearance, x: rx, z: rz, heading: Math.atan2(dx, dz) };
        }
      }
    }
    return nearest;
  }

  clearGround(x: number, z: number, setback: number) {
    if (x < 2 || z < 2 || x > chunkSize - 2 || z > chunkSize - 2) return false;
    const areas = this.occupied.get(key(cell(x), cell(z)));
    return !areas?.some(area => areaContains(area, x, z)) && !this.roadAt(x, z, setback);
  }
}
