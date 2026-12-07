import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Float32BufferAttribute,
  MeshStandardMaterial, RepeatWrapping, ShapeUtils, SRGBColorSpace, Vector2,
} from 'three';
import type { AreaFeature, Chunk } from './chunk';
import { chunkSize, project } from './geography.mjs';
import type { GeometryBatch } from './geometry';
import { Streetscape, areaContains, variation as sceneVariation } from './streetscape';
import { polish } from './surface-polish';

export const renderedRoofHeights = new WeakMap<AreaFeature, number>();

type Style = 'plaster' | 'shop' | 'glass';
const roof = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
const boundary = new MeshStandardMaterial({ color: 0xc4b598, roughness: 0.92 });
const gate = new MeshStandardMaterial({ color: 0x52615b, roughness: 0.8 });
const tank = new MeshStandardMaterial({ color: 0x384b50, roughness: 0.86 });
const cream = new MeshStandardMaterial({ color: 0xc4bbab, roughness: 0.93 });
const metalRoof = new Color(0x667277);
const concreteRoof = new Color(0xa39782);
const cladding = new Map<Style, MeshStandardMaterial>();
const tech = project(17.445, 78.381);
const centre = project(17.418, 78.458);
const oldCity = project(17.36163, 78.47467);

const colors = {
  plaster: [0xf1dbb9, 0xd0af93, 0xe0bca7, 0xd2c9ba, 0xd0d6c5, 0xe5d3a9, 0xc3d2d0, 0xe4c9b5],
  shop: [0xead8c0, 0xcfad91, 0xe9dac2, 0xb9c7bb, 0xd5b398, 0xd8b8a3, 0xc7c5bb],
  glass: [0xabc9cd, 0xc0d4d3, 0xb8c6d2, 0xa0b9b9],
};

function material(style: Style) {
  const existing = cladding.get(style);
  if (existing) return existing;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  if (style === 'glass') {
    const reflection = ctx.createLinearGradient(0, 0, 55, 64);
    reflection.addColorStop(0, '#c0e3e8');
    reflection.addColorStop(0.43, '#789ea9');
    reflection.addColorStop(1, '#314854');
    ctx.fillStyle = '#9da7aa';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = reflection;
    ctx.fillRect(3, 3, 58, 54);
    ctx.fillStyle = '#d7e8e6';
    ctx.fillRect(3, 4, 57, 2);
    ctx.fillStyle = '#697b81';
    ctx.fillRect(30, 3, 2, 54);
  } else {
    ctx.fillStyle = '#fff6e9';
    ctx.fillRect(0, 0, 64, 64);
    for (let n = 0; n < 105; n++) {
      ctx.fillStyle = n % 2 ? '#93857921' : '#c2ad8e30';
      ctx.fillRect((n * 31 + n * n) % 64, (n * 17 + n * n * 3) % 64, 1 + n % 3, 1);
    }
    ctx.fillStyle = '#e0d1bb';
    ctx.fillRect(0, 58, 64, 6);
    ctx.fillStyle = '#b9a998';
    ctx.fillRect(14, 13, 37, 35);
    const window = ctx.createLinearGradient(0, 12, 0, 45);
    window.addColorStop(0, '#74929a');
    window.addColorStop(1, '#303a38');
    ctx.fillStyle = window;
    ctx.fillRect(17, 15, 31, 31);
    ctx.fillStyle = '#cec6b5';
    ctx.fillRect(31, 15, 3, 31);
    ctx.fillRect(12, 45, 42, 3);
    if (style === 'shop') {
      ctx.fillStyle = '#cbc1ae';
      ctx.fillRect(2, 41, 60, 5);
      ctx.fillStyle = '#bba78f';
      ctx.fillRect(4, 46, 56, 9);
      ctx.fillStyle = '#f8ead1';
      ctx.fillRect(6, 55, 52, 3);
    }
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 4;
  const shared = new MeshStandardMaterial({ map, vertexColors: true, roughness: style === 'glass' ? 0.55 : 0.91 });
  polish(shared, style === 'glass' ? 'glass' : 'stucco', true, 'windows');
  cladding.set(style, shared);
  return shared;
}

class Faces {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs?: number[];

  constructor(textured = false) {
    if (textured) this.uvs = [];
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, tint: Color, u = 0, v = 0) {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(tint.r, tint.g, tint.b);
    this.uvs?.push(u, v);
  }

  wall(a: Vector2, b: Vector2, bottom: number, top: number, tint: Color, columns: number, floors: number) {
    const dx = b.x - a.x;
    const dz = b.y - a.y;
    const length = Math.hypot(dx, dz);
    if (length < 0.015) return;
    const nx = dz / length;
    const nz = -dx / length;
    this.vertex(a.x, bottom, a.y, nx, 0, nz, tint, 0, 0);
    this.vertex(a.x, top, a.y, nx, 0, nz, tint, 0, floors);
    this.vertex(b.x, bottom, b.y, nx, 0, nz, tint, columns, 0);
    this.vertex(b.x, bottom, b.y, nx, 0, nz, tint, columns, 0);
    this.vertex(a.x, top, a.y, nx, 0, nz, tint, 0, floors);
    this.vertex(b.x, top, b.y, nx, 0, nz, tint, columns, floors);
  }

  parapet(a: Vector2, b: Vector2, y: number, height: number, tint: Color) {
    const length = a.distanceTo(b);
    if (length < 0.23) return;
    const dx = (b.y - a.y) / length * 0.21;
    const dz = (a.x - b.x) / length * 0.21;
    const innerA = new Vector2(a.x - dx, a.y - dz);
    const innerB = new Vector2(b.x - dx, b.y - dz);
    this.wall(a, b, y, y + height, tint, 0, 0);
    this.wall(innerB, innerA, y, y + height, tint, 0, 0);
    for (const point of [a, innerA, b, b, innerA, innerB]) this.vertex(point.x, y + height, point.y, 0, 1, 0, tint);
  }

  finish(batch: GeometryBatch, surface: MeshStandardMaterial, section: string) {
    if (!this.positions.length) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    if (this.uvs) geometry.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    batch.add(geometry, surface, section);
  }
}

function convex(ring: Vector2[]) {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(turn) < 0.01) continue;
    if (sign && Math.sign(turn) !== sign) return false;
    sign = Math.sign(turn);
  }
  return Boolean(sign);
}

function addCompound(batch: GeometryBatch, a: Vector2, b: Vector2, streets: Streetscape) {
  const length = a.distanceTo(b);
  if (length < 7 || length > 32) return false;
  const dx = (b.x - a.x) / length;
  const dz = (b.y - a.y) / length;
  const x = (a.x + b.x) / 2 + dz * 1.9;
  const z = (a.y + b.y) / 2 - dx * 1.9;
  const extent = Math.min(length * 0.46, 8);
  if ([-extent, -extent / 2, 0, extent / 2, extent].some(d => !streets.clearGround(x + dx * d, z + dz * d, 0.85))) return false;
  const angle = -Math.atan2(dz, dx);
  const piece = extent - 1.4;
  for (const side of [-1, 1]) {
    const offset = (extent + 1.4) / 2 * side;
    batch.add(new BoxGeometry(piece, 1.02, 0.28).rotateY(angle).translate(x + dx * offset, 0.51, z + dz * offset), boundary);
    batch.add(new BoxGeometry(0.38, 1.48, 0.38).translate(x + dx * side * 1.4, 0.74, z + dz * side * 1.4), boundary);
  }
  batch.add(new BoxGeometry(2.58, 0.89, 0.13).rotateY(angle).translate(x, 0.51, z), gate);
  return true;
}

export function addBuildings(chunk: Chunk, batch: GeometryBatch, streets: Streetscape) {
  const sections = new Map<string, Chunk['buildings']>();
  for (const building of chunk.buildings) {
    // The detailed elevated station replaces its OSM building shell.
    if (/metro|station/i.test(building.name ?? '') && chunk.stations?.some(station =>
      areaContains(building, station.point[0], station.point[1]))) continue;
    const [x, z] = building.rings[0][0];
    const key = `${Math.floor(x / 330)}:${Math.floor(z / 330)}`;
    const section = sections.get(key);
    if (section) section.push(building);
    else sections.set(key, [building]);
  }
  for (const [section, buildings] of sections) addBuildingSection(chunk, buildings, batch, streets, section);
}

function addBuildingSection(chunk: Chunk, buildings: Chunk['buildings'], batch: GeometryBatch, streets: Streetscape, section: string) {
  const walls = { plaster: new Faces(true), shop: new Faces(true), glass: new Faces(true) };
  const roofs = new Faces();
  const tint = new Color();
  const coping = new Color();
  const roofTint = new Color();
  const apron = new Color();
  let compounds = 0;
  let roofDetails = 0;
  for (const building of buildings) {
    if (building.name === 'Charminar' || building.name === 'Bala Hissar Gate') continue;
    const rings = building.rings.map(ring => ring.slice(0, -1).map(([x, z]) => new Vector2(x, z)))
      .filter(ring => ring.length > 2);
    if (!rings.length) continue;
    const [outer, ...holes] = rings;
    const area = Math.abs(ShapeUtils.area(outer));
    if (area < 2) continue;
    const x = outer[0].x + chunk.x * chunkSize;
    const z = outer[0].y + chunk.z * chunkSize;
    const variation = sceneVariation(Math.round(x * 32), Math.round(z * 32));
    const nearTech = Math.hypot(x - tech[0], z - tech[1]) < 2900;
    const central = Math.hypot(x - centre[0], z - centre[1]) < 4300;
    const heritage = Math.hypot(x - oldCity[0], z - oldCity[1]) < 2850;
    const tagged = building.height && building.height !== 5.5 ? building.height : undefined;
    const office = (nearTech && area > 270 && (area > 580 || variation % 3 === 0))
      || (central && (tagged ?? 0) >= 30);
    const mixedUse = building.commercial || (area > 135 && area < 4500) || (heritage && area > 63);
    const style: Style = office ? 'glass' : mixedUse ? 'shop' : 'plaster';
    const apartment = style !== 'glass' && area > 215 && area < 2200 && (central || nearTech || variation % 5 === 0);
    const height = tagged ?? (style === 'glass' ? 13 + (variation % 7) * 3
      : apartment ? 8.8 + (variation % 6) * 2.8
      : area > 600 ? 6.5 + (variation % 4) * 2.9
      : area > 75 ? 4 + (variation % 3) * 2.6 : 3 + (variation % 5) * 0.62);
    renderedRoofHeights.set(building, height);
    const stepped = height > 11 && area > 175 && !holes.length && variation % 3 === 0 && convex(outer);
    const baseRoof = stepped ? height * (0.63 + (variation % 4) * 0.045) : height;
    const trim = area > 43 ? Math.min(apartment ? 0.49 : 0.31, baseRoof * 0.07) : 0;
    const lower = baseRoof - trim;
    const floors = Math.max(1, Math.round(lower / (style === 'glass' ? 3.5 : 3)));
    const width = style === 'glass' ? 2.4 : 3.2;
    tint.setHex(colors[style][variation % colors[style].length]).multiplyScalar(0.88 + (variation % 11) / 85);
    coping.copy(tint).multiplyScalar(style === 'glass' ? 0.72 : 1.11);
    roofTint.copy(tint).lerp(style === 'glass' ? metalRoof : concreteRoof, 0.55);
    apron.copy(tint).multiplyScalar(style === 'glass' ? 0.57 : 0.68);
    const triangles = ShapeUtils.triangulateShape(outer, holes);
    const vertices = rings.flat();
    const footprintCentre = stepped ? outer.reduce((sum, point) => sum.add(point), new Vector2()).multiplyScalar(1 / outer.length) : undefined;
    const upper = footprintCentre ? outer.map(point => footprintCentre.clone().lerp(point, 0.73 + (variation % 4) * 0.033)) : undefined;
    let roofAnchor: Vector2 | undefined;
    let roofClearance = 0;
    const detailRoof = roofDetails < 17 && area > 72 && variation % 4 === 0;
    for (const [a, b, c] of triangles) {
      const [p, q, r] = [vertices[a], vertices[b], vertices[c]];
      const signed = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      const order = signed > 0 ? [p, r, q] : [p, q, r];
      for (const vertex of order) roofs.vertex(vertex.x, baseRoof, vertex.y, 0, 1, 0, roofTint);
      if (upper) {
        for (const index of signed > 0 ? [a, c, b] : [a, b, c]) {
          const point = upper[index];
          roofs.vertex(point.x, height, point.y, 0, 1, 0, roofTint);
        }
      }
      if (detailRoof) {
        const pa = q.distanceTo(r);
        const qa = p.distanceTo(r);
        const ra = p.distanceTo(q);
        const perimeter = pa + qa + ra;
        const clearance = Math.abs(signed) / perimeter;
        if (clearance > roofClearance) {
          roofClearance = clearance;
          roofAnchor = new Vector2((pa * p.x + qa * q.x + ra * r.x) / perimeter,
            (pa * p.y + qa * q.y + ra * r.y) / perimeter);
        }
      }
    }
    if (roofAnchor && roofClearance > 0.75) {
      roofDetails++;
      const { x, y: z } = footprintCentre ? roofAnchor.lerp(footprintCentre, 0.26) : roofAnchor;
      if (style === 'glass' && roofClearance > 2) {
        batch.add(new BoxGeometry(2.9, 0.92, 1.8).translate(x, height + 0.46, z), cream);
      } else {
        batch.add(new CylinderGeometry(0.56, 0.61, 0.9, 9).translate(x, height + 0.45, z), tank);
      }
    }
    let placedCompound = false;
    for (const [i, ring] of rings.entries()) {
      const reverse = (ShapeUtils.area(ring) < 0) !== (i > 0);
      for (let j = 0; j < ring.length; j++) {
        const start = ring[j];
        const end = ring[(j + 1) % ring.length];
        const a = reverse ? end : start;
        const b = reverse ? start : end;
        const length = a.distanceTo(b);
        if (length < 0.016) continue;
        const columns = Math.max(0.4, Math.round(length / width));
        const eligible = i === 0 && length >= 7 && style !== 'glass' && !building.commercial
          && !placedCompound && compounds < 14 && area > 60 && variation % 4 <= 1;
        const x = (a.x + b.x) / 2;
        const z = (a.y + b.y) / 2;
        const frontage = eligible ? streets.roadAt(x, z, 16) : undefined;
        const facesRoad = frontage && (frontage.x - x) * (b.y - a.y) - (frontage.z - z) * (b.x - a.x) > length;
        const local = frontage && /^(residential|living_street)$/.test(frontage.road.class);
        walls[style].wall(a, b, 0.23, lower, tint, columns, floors);
        if (facesRoad && local && frontage.clearance > 3.4 && addCompound(batch, a, b, streets)) {
          compounds++;
          placedCompound = true;
        }
        roofs.wall(a, b, -0.08, 0.23, apron, 0, 0);
        if (trim) roofs.wall(a, b, lower, baseRoof, coping, 0, 0);
        const tileCut = Math.min(a.x, b.x) < 0.02 && Math.max(a.x, b.x) < 0.02
          || Math.min(a.y, b.y) < 0.02 && Math.max(a.y, b.y) < 0.02
          || Math.min(a.x, b.x) > chunkSize - 0.02 || Math.min(a.y, b.y) > chunkSize - 0.02;
        if (i === 0 && !tileCut && area > 72) roofs.parapet(a, b, baseRoof, style === 'glass' ? 0.35 : 0.58, coping);
        if (i === 0 && !tileCut && area > 22) batch.contact(a.x, a.y, b.x, b.y, 0.012, 0.73, 0.32);
        if (upper && i === 0) {
          const p = upper[j];
          const q = upper[(j + 1) % upper.length];
          const from = reverse ? q : p;
          const to = reverse ? p : q;
          const levels = Math.max(1, Math.round((height - baseRoof) / 3.2));
          walls[style].wall(from, to, baseRoof, height, tint, Math.max(0.4, p.distanceTo(q) / width), levels);
          roofs.parapet(from, to, height, 0.49, coping);
        }
      }
    }
  }
  for (const style of Object.keys(walls) as Style[]) walls[style].finish(batch, material(style), section);
  roofs.finish(batch, roof, section);
}
