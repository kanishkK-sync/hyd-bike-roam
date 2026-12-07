import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Path, RepeatWrapping, Shape, ShapeGeometry, SRGBColorSpace,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AreaFeature, Chunk, Point } from './chunk';
import { addBuildings } from './buildings';
import { Streetscape, variation } from './streetscape';
import { drawDeck, type DeckSample } from './flyovers';
import { addMedians, medianWidth, type StreetlightPlacement } from './medians';
import { arterialClass, roadEdge, sidewalkWidth } from './road-classes.mjs';
import type { BarrierGrid } from './barriers';
import { waterSurface } from './water';
import { addRoadFurniture } from './road-furniture';
import { polish } from './surface-polish';

export const palette = {
  asphalt: new MeshStandardMaterial({ color: 0x737776, roughness: 0.98 }),
  localAsphalt: new MeshStandardMaterial({ color: 0x85837b, roughness: 0.98 }),
  shoulder: new MeshStandardMaterial({ color: 0x9d9d88 }),
  sidewalk: new MeshStandardMaterial({ color: 0xb1a68e }),
  curb: new MeshStandardMaterial({ color: 0x777969 }),
  paint: new MeshStandardMaterial({ color: 0xe6dfbd }),
  divider: new MeshStandardMaterial({ color: 0x918c79 }),
  sidewalkEdge: new MeshStandardMaterial({ color: 0xbbb49f }),
  concrete: new MeshStandardMaterial({ color: 0x7f8b8d }),
  rail: new MeshStandardMaterial({ color: 0x414c50 }),
  water: waterSurface,
  park: new MeshStandardMaterial({ color: 0x648055 }),
  sand: new MeshStandardMaterial({ color: 0xd5c6a8 }),
  mist: new MeshStandardMaterial({ color: 0xb9bec2 }),
  rose: new MeshStandardMaterial({ color: 0xad8b7a }),
  slate: new MeshStandardMaterial({ color: 0x8b9ba2 }),
};

function streetTextures() {
  if (palette.asphalt.map) return;
  function texture(surface: 'asphalt' | 'pavers' | 'concrete') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = surface === 'pavers' ? '#e4decb' : surface === 'concrete' ? '#d4cfc0' : '#777974';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 1700; i++) {
      const seed = variation(i, i * i + 71);
      ctx.fillStyle = seed & 1 ? '#171b1717' : '#f9f7e927';
      ctx.fillRect((seed >>> 8) % 128, (seed >>> 17) % 128, i % 3 === 0 ? 2 : 1, 1);
    }
    if (surface === 'pavers') {
      ctx.strokeStyle = '#938c7870';
      ctx.lineWidth = 1.2;
      for (let y = 0; y < 128; y += 16) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(128, y);
        for (let x = y % 32 ? 16 : 0; x < 128; x += 32) {
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + 16);
        }
        ctx.stroke();
      }
    }
    const map = new CanvasTexture(canvas);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    return map;
  }
  palette.asphalt.map = texture('asphalt');
  palette.localAsphalt.map = palette.asphalt.map;
  palette.sidewalk.map = texture('pavers');
  palette.divider.map = texture('concrete');
  palette.sidewalkEdge.map = palette.divider.map;
  polish(palette.asphalt, 'asphalt', true);
  polish(palette.localAsphalt, 'asphalt', true);
  polish(palette.sidewalk, 'pavers', true);
  polish(palette.divider, 'concrete');
  polish(palette.sidewalkEdge, 'concrete');
}

const contactShade = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide });
contactShade.forceSinglePass = true;

export class GeometryBatch {
  private batches = new Map<string, { material: MeshStandardMaterial; parts: BufferGeometry[] }>();
  private contactPositions: number[] = [];
  private contactColors: number[] = [];

  contact(ax: number, az: number, bx: number, bz: number, y: number, width: number, opacity: number) {
    const length = Math.hypot(bx - ax, bz - az);
    if (length <= 0.22) return;
    const x = (bz - az) * width / length;
    const z = (ax - bx) * width / length;
    for (const [px, pz, alpha] of [[ax, az, opacity], [ax + x, az + z, 0], [bx, bz, opacity],
      [bx, bz, opacity], [ax + x, az + z, 0], [bx + x, bz + z, 0]]) {
      this.contactPositions.push(px, y, pz);
      this.contactColors.push(0.08, 0.065, 0.049, alpha);
    }
  }

  add(geometry: BufferGeometry, material: MeshStandardMaterial, section = '') {
    const positions = geometry.getAttribute('position');
    if (positions?.count) {
      const flat = geometry.index ? geometry.toNonIndexed() : geometry;
      const packed = new BufferGeometry();
      packed.setAttribute('position', flat.getAttribute('position'));
      packed.setAttribute('normal', flat.getAttribute('normal'));
      for (const attribute of ['uv', 'color']) {
        if (flat.hasAttribute(attribute) && (attribute === 'uv' ? material.map : material.vertexColors)) {
          packed.setAttribute(attribute, flat.getAttribute(attribute));
        }
      }
      const key = `${material.uuid}/${section}`;
      const bucket = this.batches.get(key);
      if (bucket) bucket.parts.push(packed);
      else this.batches.set(key, { material, parts: [packed] });
      if (flat !== geometry) flat.dispose();
    }
    geometry.dispose();
  }

  finish(group: Group, shadows = true) {
    for (const { material, parts } of this.batches.values()) {
      const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts);
      if (geometry) {
        const mesh = new Mesh(geometry, material);
        if (shadows) {
          geometry.computeBoundingBox();
          const bounds = geometry.boundingBox!;
          mesh.castShadow = material !== waterSurface && bounds.max.y - bounds.min.y > 0.16;
          mesh.receiveShadow = true;
        }
        group.add(mesh);
      }
      if (parts.length > 1) parts.forEach(part => part.dispose());
    }
    this.batches.clear();
    if (this.contactPositions.length) {
      const shade = new BufferGeometry();
      shade.setAttribute('position', new BufferAttribute(new Float32Array(this.contactPositions), 3));
      shade.setAttribute('color', new BufferAttribute(new Float32Array(this.contactColors), 4));
      const mesh = new Mesh(shade, contactShade);
      mesh.renderOrder = 1;
      group.add(mesh);
      this.contactPositions = [];
      this.contactColors = [];
    }
  }
}

function surface(area: AreaFeature, y: number) {
  const [outer, ...holes] = area.rings;
  const shape = new Shape();
  function trace(path: Path, ring: Point[]) {
    path.moveTo(ring[0][0], -ring[0][1]);
    for (const [x, z] of ring.slice(1)) path.lineTo(x, -z);
    path.closePath();
  }
  trace(shape, outer);
  for (const ring of holes) {
    const hole = new Path();
    trace(hole, ring);
    shape.holes.push(hole);
  }
  return new ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, y, 0);
}

function ribbon(points: Point[], width: number, y: number, shift = 0, textureScale = 0,
  blocked?: (x: number, z: number, radius: number) => boolean) {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
    const [ax, az] = points[Math.max(0, i - 1)];
    const [bx, bz] = points[Math.min(points.length - 1, i + 1)];
    const before = Math.hypot(x - ax, z - az);
    const after = Math.hypot(bx - x, bz - z);
    const nx = (before ? (z - az) / before : 0) + (after ? (bz - z) / after : 0);
    const nz = (before ? (ax - x) / before : 0) + (after ? (x - bx) / after : 0);
    const length = Math.hypot(nx, nz);
    const offset = width / 2 / (length || 1);
    const center = shift / (length || 1);
    vertices.push(x + nx * (offset + center), y, z + nz * (offset + center),
      x + nx * (center - offset), y, z + nz * (center - offset));
    const index = i * 2;
    if (i && !blocked) indices.push(index - 2, index - 1, index, index, index - 1, index + 1);
  }
  if (blocked) {
    for (let i = 1; i < points.length; i++) {
      const start = (i - 1) * 6;
      const [lx, , lz, rx, , rz, ex, , ez, fx, , fz] = vertices.slice(start, start + 12);
      const length = Math.max(Math.hypot(ex - lx, ez - lz), Math.hypot(fx - rx, fz - rz));
      const steps = Math.max(1, Math.ceil(length / 2));
      const reach = Math.hypot(width / 2, length / (2 * steps));
      let from: number | undefined;
      const left = (t: number) => [lx + (ex - lx) * t, y, lz + (ez - lz) * t];
      const right = (t: number) => [rx + (fx - rx) * t, y, rz + (fz - rz) * t];
      for (let step = 0; step <= steps; step++) {
        const t = (step + 0.5) / steps;
        const x = (lx + rx + (ex + fx - lx - rx) * t) / 2;
        const z = (lz + rz + (ez + fz - lz - rz) * t) / 2;
        if (step < steps && !blocked(x, z, reach)) {
          from ??= step / steps;
        } else if (from !== undefined) {
          const end = step / steps;
          const base = vertices.length / 3;
          vertices.push(...left(from), ...right(from), ...left(end), ...right(end));
          indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
          from = undefined;
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
  if (textureScale) {
    const uv = new Float32Array(vertices.length / 3 * 2);
    for (let i = 0; i < vertices.length / 3; i++) {
      uv[i * 2] = vertices[i * 3] / textureScale;
      uv[i * 2 + 1] = vertices[i * 3 + 2] / textureScale;
    }
    geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function paintSegment(x: number, z: number, dx: number, dz: number, length: number, width: number, y: number, vertices: number[]) {
  const ex = x + dx * length;
  const ez = z + dz * length;
  const ox = dz * width / 2;
  const oz = -dx * width / 2;
  vertices.push(x + ox, y, z + oz, x - ox, y, z - oz, ex + ox, y, ez + oz,
    ex + ox, y, ez + oz, x - ox, y, z - oz, ex - ox, y, ez - oz);
}

function streetDetails(road: Chunk['roads'][number], level: number, lanePaint: number[], streets: Streetscape) {
  const median = medianWidth(road, streets);
  const { width, innerSide } = streets.carriageway(road);
  const offsets = !innerSide && median ? [-(width + median) / 4, (width + median) / 4] : [0];
  if (!innerSide && road.oneWay && width < 8) return;
  const highway = road.class === 'motorway';
  let distance = 6;
  for (let i = 1; i < road.points.length; i++) {
    const [ax, az] = road.points[i - 1];
    const dx = road.points[i][0] - ax;
    const dz = road.points[i][1] - az;
    const length = Math.hypot(dx, dz);
    if (!length) continue;
    const ux = dx / length;
    const uz = dz / length;
    for (; distance < length; distance += highway ? 12 : 8.8) {
      const dash = Math.min(highway ? 4 : 2.7, length - distance);
      if (dash < 1.1) continue;
      const x = ax + ux * distance;
      const z = az + uz * distance;
      for (const offset of offsets) {
        const px = x + uz * offset, pz = z - ux * offset;
        if (!road.elevation && streets.roadAt(px, pz, dash, road)) continue;
        paintSegment(px, pz, ux, uz, dash, 0.13, level + 0.025, lanePaint);
      }
    }
    distance -= length;
  }
}

export function buildChunk(chunk: Chunk, batch: GeometryBatch, streets: Streetscape,
  decks: Map<number, DeckSample[]>, barriers: BarrierGrid, medianLights: StreetlightPlacement[]) {
  streetTextures();
  for (const park of chunk.parks) batch.add(surface(park, 0.04), palette.park);
  for (const water of chunk.water) {
    const geometry = 'rings' in water
      ? surface(water, 0.08)
      : ribbon(water.points, water.class === 'river' ? 9 : 2.5, 0.075);
    batch.add(geometry, palette.water);
  }
  const lanePaint: number[] = [];
  for (const [i, road] of chunk.roads.entries()) {
    const deck = decks.get(i);
    if (deck) {
      drawDeck(batch, deck, road, barriers);
      continue;
    }
    const { width, innerSide, pair } = streets.carriageway(road);
    const height = road.elevation ?? 0;
    const level = height + (width >= 8 ? 0.19 : width >= 4 ? 0.16 : 0.13);
    const arterial = arterialClass.test(road.class);
    const pavement = sidewalkWidth(road);
    const edge = roadEdge(road);
    const intersection = (x: number, z: number, radius: number) => Boolean(streets.roadAt(x, z, radius, road, pair));
    batch.add(ribbon(road.points, width + (innerSide ? edge + 0.35 : edge * 2), height ? level - 0.018 : 0.106,
      innerSide * (0.35 - edge) / 2), palette.shoulder);
    batch.add(ribbon(road.points, width, level, 0, 10), arterial ? palette.asphalt : palette.localAsphalt);
    if (pavement) {
      for (const side of [-1, 1]) {
        if (side !== innerSide) {
          batch.add(ribbon(road.points, pavement, level + 0.055,
            side * (width / 2 + 0.13 + pavement / 2), 4, intersection), palette.sidewalk);
        }
        batch.add(ribbon(road.points, 0.23, level + 0.078, side * (width / 2 + 0.09), 0, intersection), palette.curb);
      }
    }
    if (arterial) {
      for (const side of [-1, 1]) {
        if (height) batch.add(ribbon(road.points, 0.35, level + 0.055, side * width / 2), palette.curb);
        batch.add(ribbon(road.points, 0.11, level + 0.024, side * (width / 2 - 0.44), 0,
          height ? undefined : intersection), palette.paint);
      }
    }
    if (arterial || /^(tertiary|residential|unclassified)$/.test(road.class)) {
      streetDetails(road, level, lanePaint, streets);
    }
    if (height) batch.add(ribbon(road.points, width, level - 0.25), palette.concrete);
  }
  addMedians(chunk, streets, batch, barriers, medianLights);
  addRoadFurniture(chunk, streets, batch, barriers);
  if (lanePaint.length) {
    const paint = new BufferGeometry();
    paint.setAttribute('position', new BufferAttribute(new Float32Array(lanePaint), 3));
    paint.computeVertexNormals();
    batch.add(paint, palette.paint);
  }
  for (const rail of chunk.metro) {
    const height = rail.elevation ?? 8;
    batch.add(ribbon(rail.points, 7, height), palette.concrete);
    batch.add(ribbon(rail.points, 3.8, height + 0.12), palette.rail);
    let station = 0;
    for (let i = 1; i < rail.points.length; i++) {
      const [ax, az] = rail.points[i - 1];
      const [bx, bz] = rail.points[i];
      const length = Math.hypot(bx - ax, bz - az);
      for (; station < length; station += 32) {
        const t = station / length;
        batch.add(new BoxGeometry(2, height, 2).translate(ax + (bx - ax) * t, height / 2, az + (bz - az) * t), palette.concrete);
      }
      station -= length;
    }
  }
  addBuildings(chunk, batch, streets);
}
