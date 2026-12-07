import {
  BoxGeometry, CanvasTexture, CylinderGeometry, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three';
import { isRidable, type Chunk, type LineFeature, type Point } from './chunk';
import { chunkSize, project, tileIndex } from './geography.mjs';
import { GeometryBatch, palette } from './geometry';
import type { Streetscape } from './streetscape';
import type { BarrierGrid } from './barriers';

const coating = new MeshStandardMaterial({ color: 0xc2c2ae, roughness: 0.81 });
const pole = new MeshStandardMaterial({ color: 0x8b8d86, metalness: 0.39, roughness: 0.68 });
const urbanArterial = (road: LineFeature) => /^(primary|secondary|trunk)$/.test(road.class);
const targets = [
  { lat: 17.4213, lon: 78.4840, name: 'TANK BUND', local: 'ట్యాంక్ బండ్', green: false, placements: 2 },
  { lat: 17.4489, lon: 78.3832, name: 'HITEC CITY', local: 'హైటెక్ సిటీ', green: false, placements: 2 },
  { lat: 17.36212, lon: 78.47454, name: 'CHARMINAR', local: 'చార్మినార్', green: false, placements: 3 },
  { lat: 17.2542, lon: 78.37936, name: 'SHAMSHABAD', local: 'శంషాబాద్', green: true, placements: 2 },
  { lat: 17.43345, lon: 78.50213, name: 'SECUNDERABAD', local: 'సికింద్రాబాద్', green: false, placements: 2 },
  { lat: 17.37615, lon: 78.44162, name: 'TOLICHOWKI', local: 'టోలిచౌకి', green: false, placements: 2 },
] as const;
const signs = targets.map(item => ({ ...item, point: project(item.lat, item.lon) }));
let signMaterial: MeshStandardMaterial | undefined;

function signAtlas() {
  if (signMaterial) return signMaterial;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  for (const [i, sign] of signs.entries()) {
    const x = i % 2 * 256;
    const z = Math.floor(i / 2) * 128;
    ctx.fillStyle = '#17553c';
    ctx.fillRect(x, z, 256, 128);
    ctx.strokeStyle = '#eff3d7';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 5, z + 5, 246, 118);
    ctx.fillStyle = '#fffae7';
    ctx.font = 'bold 24px "Nirmala UI", "Noto Sans Telugu", sans-serif';
    ctx.fillText(sign.local, x + 18, z + 45, 170);
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText(sign.name, x + 18, z + 82, 171);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x + 219, z + 89);
    ctx.lineTo(x + 219, z + 29);
    ctx.lineTo(x + 204, z + 46);
    ctx.moveTo(x + 219, z + 29);
    ctx.lineTo(x + 234, z + 46);
    ctx.stroke();
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return signMaterial = new MeshStandardMaterial({ map, roughness: 0.64, emissive: 0x738591,
    emissiveMap: map, emissiveIntensity: 0.22 });
}

interface JunctionArm { path: LineFeature; direction: Point; length: number; }

function crosswalks(chunk: Chunk, streets: Streetscape, batch: GeometryBatch, barriers: BarrierGrid) {
  const nodes = new Map<string, { point: Point; arms: JunctionArm[] }>();
  for (const path of chunk.roads) {
    if (path.elevation || path.class.startsWith('motorway') || !isRidable(path)) continue;
    for (let i = 0; i < path.points.length; i++) {
      const point = path.points[i];
      const [x, z] = point;
      if (Math.min(x, z, chunkSize - x, chunkSize - z) < 13) continue;
      const key = `${x}:${z}`;
      let node = nodes.get(key);
      if (!node) nodes.set(key, node = { point, arms: [] });
      for (const neighbor of [path.points[i - 1], path.points[i + 1]]) {
        if (!neighbor) continue;
        const dx = neighbor[0] - x;
        const dz = neighbor[1] - z;
        const length = Math.hypot(dx, dz);
        if (length < 0.8) continue;
        const direction: Point = [dx / length, dz / length];
        if (!node.arms.some(arm => direction[0] * arm.direction[0] + direction[1] * arm.direction[1] > 0.9)) {
          node.arms.push({ path, direction, length });
        }
      }
    }
  }
  let painted = 0;
  for (const { point: [x, z], arms } of nodes.values()) {
    if (painted >= 45 || arms.length < 3 || !arms.some(({ path }) => urbanArterial(path))) continue;
    for (const { path, direction: [dx, dz], length } of arms) {
      if (!urbanArterial(path) || length < 8.7) continue;
      const { width, innerSide } = streets.carriageway(path);
      if (innerSide && path.class === 'trunk') continue;
      const offset = Math.min(length - 1.8, 6.75 + width * 0.2);
      const rotation = Math.atan2(dx, dz);
      const level = width >= 8 ? 0.19 : width >= 4 ? 0.16 : 0.13;
      const count = Math.floor((width - 1.35) / 0.86);
      for (let stripe = 0; stripe < count; stripe++) {
        const across = (stripe - (count - 1) / 2) * 0.86;
        const px = x + dx * offset + dz * across;
        const pz = z + dz * offset - dx * across;
        if ([-1.35, 0, 1.35].some(along => barriers.occupied(px + dx * along, pz + dz * along, 0))) continue;
        batch.add(new PlaneGeometry(0.42, 2.7).rotateX(-Math.PI / 2).rotateY(rotation)
          .translate(px, level + 0.028, pz), coating);
      }
      painted++;
    }
  }
}

export function addRoadFurniture(chunk: Chunk, streets: Streetscape, batch: GeometryBatch, barriers: BarrierGrid) {
  crosswalks(chunk, streets, batch, barriers);
  for (const [i, sign] of signs.entries()) {
    if (tileIndex(sign.point[0]) !== chunk.x || tileIndex(sign.point[1]) !== chunk.z) continue;
    const x = sign.point[0] - chunk.x * chunkSize;
    const z = sign.point[1] - chunk.z * chunkSize;
    const near = streets.roadAt(x, z, 55, undefined, undefined, road => urbanArterial(road) || road.class.startsWith('motorway'));
    if (!near) continue;
    const { width } = streets.carriageway(near.road);
    const guide = Math.atan2(x - near.x, z - near.z);
    const facing = near.heading + (Math.cos(guide - near.heading) < 0 ? Math.PI : 0);
    const dx = Math.sin(facing);
    const dz = Math.cos(facing);
    for (let index = 0; index < sign.placements; index++) {
      const ahead = -9 - index * 27;
      const offset = width / 2 + 2.25;
      const signX = near.x + dx * ahead - dz * offset;
      const signZ = near.z + dz * ahead + dx * offset;
      if (!streets.clearGround(signX, signZ, 0.42)) continue;
      const gantry = index === 0 && width >= 7.5;
      const boardX = gantry ? near.x + dx * ahead : signX;
      const boardZ = gantry ? near.z + dz * ahead : signZ;
      if (gantry) {
        batch.add(new BoxGeometry(width + 4.5, 0.3, 0.3).rotateY(facing).translate(boardX, 7.7, boardZ), pole);
        for (const side of [-1, 1]) batch.add(new CylinderGeometry(0.14, 0.18, 7.7, 6).translate(boardX + dz * side * (width / 2 + 2), 3.85, boardZ - dx * side * (width / 2 + 2)), pole);
      }
      const panel = new PlaneGeometry(gantry ? 5.4 : 3.6, 1.8).rotateY(facing + Math.PI).translate(boardX, gantry ? 6.7 : 3.42, boardZ);
      const uv = panel.getAttribute('uv');
      for (let vertex = 0; vertex < uv.count; vertex++) {
        uv.setXY(vertex, (i % 2 + 0.012 + uv.getX(vertex) * 0.976) / 2,
          1 - (Math.floor(i / 2) + 0.988 - uv.getY(vertex) * 0.976) / 4);
      }
      batch.add(panel, signAtlas());
      for (const side of [-1, 1]) {
        batch.add(new CylinderGeometry(0.057, 0.084, 4.1, 5)
          .translate(signX + dz * side * 1.19, 2.05, signZ - dx * side * 1.19), pole);
      }
    }
  }
}
