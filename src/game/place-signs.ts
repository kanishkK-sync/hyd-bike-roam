import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, Mesh,
  MeshStandardMaterial, SRGBColorSpace,
} from 'three';
import type { AreaFeature, Chunk, NamedPlace, PlaceKind, Point } from './chunk';
import { GeometryBatch } from './geometry';
import { areaContains, footprintBounds, Streetscape, variation } from './streetscape';
import { renderedRoofHeights } from './buildings';
import { chunkSize } from './geography.mjs';
import { roadEdge } from './road-classes.mjs';

const columns = 4;
const slotWidth = 256;
const slotHeight = 72;
const limit = 56;
const cellSize = 120;
const pool: HTMLCanvasElement[] = [];
const brass = new MeshStandardMaterial({ color: 0x8e5834, roughness: 0.67, metalness: 0.4 });
const iron = new MeshStandardMaterial({ color: 0x262429, roughness: 0.7, metalness: 0.18 });
const entranceGlass = new MeshStandardMaterial({ color: 0x3e413f, roughness: 0.49, metalness: 0.16 });
const flare = new MeshStandardMaterial({ color: 0xffb364, emissive: 0xff8833, emissiveIntensity: 0.12 });
const shopGlass = new MeshStandardMaterial({ color: 0x577571, emissive: 0xffb66a,
  emissiveIntensity: 0.08, roughness: 0.53, metalness: 0.1 });
const shutter = new MeshStandardMaterial({ color: 0x777f7a, metalness: 0.28, roughness: 0.66 });
const stripedCanvas = [0x9f5039, 0x466858, 0x355676, 0x756047]
  .map(color => new MeshStandardMaterial({ color, roughness: 0.96 }));
const paleCanvas = new MeshStandardMaterial({ color: 0xe1cba2, roughness: 0.97 });
const localStores = [
  ['Deccan Kirana & General Stores', 'కిరాణా దుకాణం', 'shop'],
  ['Lal Darwaza Tiffins', 'టిఫిన్స్', 'food'],
  ['Safa Bakery', 'బేకరీ', 'food'],
  ['Nizam Chai Point', 'ఇరానీ చాయ్', 'food'],
  ['Sri Sai Medical & General Stores', 'మెడికల్ స్టోర్స్', 'shop'],
  ['Golkonda Tailors', 'దర్జీ దుకాణం', 'shop'],
  ['Abids Stationery', 'స్టేషనరీ', 'shop'],
  ['Meher Bangle House', 'గాజుల దుకాణం', 'shop'],
  ['Charminar Mobile Repairs', 'మొబైల్ రిపేర్', 'shop'],
  ['Gulzar Sweet House', 'మిఠాయి దుకాణం', 'food'],
] as const;

export const placeKinds: Record<PlaceKind, { label: string; local: string; rank: number }> = {
  cinema: { label: 'Cinema', local: 'సినిమా', rank: 6 },
  mall: { label: 'Mall', local: 'షాపింగ్ మాల్', rank: 5 },
  hospital: { label: 'Hospital', local: 'ఆసుపత్రి', rank: 5 },
  food: { label: 'Food & drink', local: 'ఆహారం', rank: 3 },
  shop: { label: 'Shop', local: 'దుకాణం', rank: 3 },
  building: { label: 'Building', local: 'భవనం', rank: 2 },
};

interface Mounted {
  place: NamedPlace;
  x: number; z: number; nx: number; nz: number;
  width: number; height: number; y: number;
  mounted: boolean;
  retail?: boolean;
  projection?: number;
}

type Footprint = { area: AreaFeature; id: number };
const footprintCell = 35;
const indexKey = (x: number, z: number) => `${x}:${z}`;

function indexFootprints(buildings: AreaFeature[]) {
  const index = new Map<string, Footprint[]>();
  buildings.forEach((area, id) => {
    if (!renderedRoofHeights.has(area)) return;
    const { minX, maxX, minZ, maxZ } = footprintBounds(area.rings[0]);
    for (let x = Math.floor(minX / footprintCell); x <= Math.floor(maxX / footprintCell); x++) {
      for (let z = Math.floor(minZ / footprintCell); z <= Math.floor(maxZ / footprintCell); z++) {
        const key = indexKey(x, z);
        const bucket = index.get(key);
        if (bucket) bucket.push({ area, id });
        else index.set(key, [{ area, id }]);
      }
    }
  });
  return index;
}

function frontage(place: NamedPlace, footprints: Map<string, Footprint[]>, streets: Streetscape,
  occupied: Map<string, [number, number][]>, only?: Footprint) {
  const [x, z] = place.point;
  const column = Math.floor(x / footprintCell);
  const row = Math.floor(z / footprintCell);
  const searched = new Set<number>();
  let best = Infinity;
  let selection: { board: Mounted; key: string; slot: [number, number]; id: number } | undefined;
  const shop = place.kind === 'food' || place.kind === 'shop';
  const cinema = place.kind === 'cinema';
  for (let cx = column - 1; cx <= column + 1; cx++) {
    for (let cz = row - 1; cz <= row + 1; cz++) {
      for (const { area, id } of footprints.get(indexKey(cx, cz)) ?? []) {
        if (searched.has(id) || only && only.id !== id) continue;
        searched.add(id);
        const inside = areaContains(area, x, z);
        const sameName = area.name !== undefined && (area.name === place.name || area.name === place.en);
        const roof = renderedRoofHeights.get(area)!;
        const penalty = only ? 0 : sameName ? -15 : inside ? 0 : 24;
        const outline = area.rings[0];
        for (let i = 1; i < outline.length; i++) {
          const [ax, az] = outline[i - 1];
          const [bx, bz] = outline[i];
          const length = Math.hypot(bx - ax, bz - az);
          if (length < (cinema ? 3.8 : shop ? 3.15 : 2.55)
            || [0, chunkSize].some(edge => Math.abs(ax - edge) < 0.015 && Math.abs(bx - edge) < 0.015
              || Math.abs(az - edge) < 0.015 && Math.abs(bz - edge) < 0.015)) continue;
          const ux = (bx - ax) / length;
          const uz = (bz - az) / length;
          let nx = uz;
          let nz = -ux;
          const mx = (ax + bx) / 2;
          const mz = (az + bz) / 2;
          if (areaContains(area, mx + nx * 0.22, mz + nz * 0.22)) {
            nx = -nx; nz = -nz;
          }
          const projected = Math.max(0, Math.min(length, (x - ax) * ux + (z - az) * uz));
          const distance = Math.hypot(x - ax - ux * projected, z - az - uz * projected);
          if (!only && !sameName && !inside && distance > (shop ? 12 : 32)) continue;
          const front = Math.max(0.5, Math.min(length - 0.5, only ? length / 2 : projected));
          const px = ax + ux * front, pz = az + uz * front;
          const near = streets.roadAt(px, pz, only ? 12 : shop ? 25 : 46, undefined, undefined, road =>
            !only || only.area.commercial || /^(trunk|primary|secondary|tertiary|unclassified)$/.test(road.class));
          if (!near || (near.x - px) * nx + (near.z - pz) * nz < 0.7) continue;
          const parallel = Math.abs(ux * Math.sin(near.heading) + uz * Math.cos(near.heading));
          if (parallel < (only ? 0.76 : 0.39)) continue;
          const width = Math.min(length - 0.6, cinema ? 8.5 : shop ? 5.5 : 6.4);
          const key = `${id}:${i}`;
          const half = width / 2 + 0.22;
          const origin = Math.max(half, Math.min(length - half, front));
          for (const move of [0, width + 0.45, -width - 0.45, 2 * width + 0.75, -2 * width - 0.75]) {
            const p = origin + move;
            const slot: [number, number] = [p - half, p + half];
            if (slot[0] < -0.001 || slot[1] > length + 0.001
              || occupied.get(key)?.some(([start, end]) => slot[0] < end && slot[1] > start)) continue;
            const score = (only ? 0 : distance) + penalty + Math.abs(move) * 0.45 + near.clearance * 0.42
              + (1 - parallel) * 10 - width * 0.34;
            if (score >= best) continue;
            best = score;
            let projection = 0.74;
            for (const along of [p - width / 2, p, p + width / 2]) {
              const roadside = streets.roadAt(ax + ux * along, az + uz * along, 3.6);
              if (roadside) projection = Math.min(projection, roadside.clearance - roadEdge(roadside.road) - 0.11);
            }
            const height = cinema ? 1.5 : shop ? 0.74 : 1.02;
            const y = Math.min(roof - height / 2 - 0.12, cinema ? 3.6 : shop ? 2.62 : 3.04);
            selection = { key, slot, id, board: { place, x: ax + ux * p + nx * 0.035, z: az + uz * p + nz * 0.035,
              nx, nz, width, height, y, mounted: true, retail: shop, projection } };
          }
        }
      }
    }
  }
  if (selection) {
    const intervals = occupied.get(selection.key) ?? [];
    intervals.push(selection.slot);
    occupied.set(selection.key, intervals);
    return selection;
  }
}

function nearbySign(place: NamedPlace, streets: Streetscape): Mounted | undefined {
  const [x, z] = place.point;
  const near = streets.roadAt(x, z, placeKinds[place.kind].rank >= 5 ? 65 : 22);
  if (!near) return;
  const sideX = Math.cos(near.heading);
  const sideZ = -Math.sin(near.heading);
  const side = (x - near.x) * sideX + (z - near.z) * sideZ < 0 ? -1 : 1;
  const offset = streets.carriageway(near.road).width / 2 + 2.4;
  const px = near.x + sideX * side * offset;
  const pz = near.z + sideZ * side * offset;
  const cinema = place.kind === 'cinema';
  if (!streets.clearGround(px, pz, 0.7)) return;
  return { place, x: px, z: pz, nx: -sideX * side, nz: -sideZ * side, width: cinema ? 5.3 : 3.5,
    height: cinema ? 1.45 : 1, y: cinema ? 3.25 : 1.9, mounted: false };
}

function drawLabel(ctx: CanvasRenderingContext2D, board: Mounted, slot: number) {
  const left = slot % columns * slotWidth;
  const top = Math.floor(slot / columns) * slotHeight;
  const { place } = board;
  const cinema = place.kind === 'cinema';
  const tavern = place.kind === 'food' || place.kind === 'shop';
  const ink = ['#263e39', '#462d2b', '#25384e', '#414232'][variation(Math.round(board.x), Math.round(board.z)) % 4];
  ctx.fillStyle = cinema ? '#341c2b' : tavern ? ink : '#23343e';
  ctx.fillRect(left, top, slotWidth, slotHeight);
  ctx.strokeStyle = cinema ? '#ffb56a' : tavern ? '#d0a67e' : '#b3c4c5';
  ctx.lineWidth = cinema ? 3 : 1.2;
  ctx.strokeRect(left + 5, top + 5, slotWidth - 10, slotHeight - 10);
  ctx.textAlign = 'center';
  ctx.fillStyle = cinema ? '#fff2d3' : '#fff3dc';
  const title = place.en || place.name;
  const local = place.te || (place.en && place.en !== place.name ? place.name : placeKinds[place.kind].local);
  ctx.font = `700 ${cinema ? 29 : 26}px "Nirmala UI", system-ui, sans-serif`;
  ctx.fillText(title, left + slotWidth / 2, top + 33, slotWidth - 23);
  ctx.font = '600 16px "Nirmala UI", system-ui, sans-serif';
  ctx.fillStyle = cinema ? '#ffb972' : '#e5ccad';
  ctx.fillText(local, left + slotWidth / 2, top + 55, slotWidth - 22);
}

function mount(board: Mounted, batch: GeometryBatch) {
  const { x, y, z, nx, nz, width, height, place, mounted } = board;
  const angle = Math.atan2(nx, nz);
  const cinema = place.kind === 'cinema';
  if (mounted) {
    batch.add(new BoxGeometry(width, height, 0.045).rotateY(angle)
      .translate(x - nx * 0.029, y, z - nz * 0.029), iron);
  }
  if (board.retail) {
    const seed = variation(Math.round(x * 7), Math.round(z * 7));
    const isShut = seed % 4 === 0;
    const bayHeight = Math.max(0.5, y - height / 2 - 0.21);
    const bayWidth = width * 0.92;
    const bay = (w: number, h: number, d: number, across: number, yy: number, depth: number,
      material: MeshStandardMaterial) => {
      batch.add(new BoxGeometry(w, h, d).rotateY(angle)
        .translate(x + nz * across + nx * depth, yy, z - nx * across + nz * depth), material);
    };
    bay(bayWidth, bayHeight, 0.055, 0, 0.18 + bayHeight / 2, 0.01, iron);
    bay(bayWidth - 0.15, bayHeight - 0.13, 0.025, 0, 0.19 + bayHeight / 2, 0.044, isShut ? shutter : shopGlass);
    if (isShut) {
      for (let row = 0.32; row < bayHeight + 0.06; row += 0.16) {
        bay(bayWidth - 0.16, 0.021, 0.016, 0, row, 0.062, iron);
      }
    } else {
      for (const split of [-0.32, 0.06, 0.35]) bay(0.046, bayHeight, 0.042, split * bayWidth, 0.18 + bayHeight / 2, 0.065, iron);
      bay(bayWidth, 0.066, 0.065, 0, 0.2 + bayHeight * 0.68, 0.068, iron);
      bay(bayWidth * 0.75, 0.042, 0.055, 0, y - height / 2 - 0.075, 0.085, flare);
    }
    const projection = board.projection ?? 0;
    if (projection > 0.32) {
      const size = bayWidth / 9;
      for (let i = 0; i < 9; i++) {
        const fabric = i % 2 ? paleCanvas : stripedCanvas[seed % stripedCanvas.length];
        bay(size, 0.09, projection, (i - 4) * size, y - height / 2 - 0.13, projection / 2 - 0.035, fabric);
        bay(size, 0.13, 0.05, (i - 4) * size, y - height / 2 - 0.18, projection - 0.06, fabric);
      }
    }
  }
  if (cinema && (!mounted || (board.projection ?? 0) > 0.32)) {
    const depth = mounted ? Math.min(0.68, board.projection!) : 0.42;
    batch.add(new BoxGeometry(width + 0.46, 0.28, depth).rotateY(angle)
      .translate(x + nx * (depth / 2 - 0.15), y - height / 2 - 0.14, z + nz * (depth / 2 - 0.15)), iron);
    batch.add(new BoxGeometry(width + 0.32, 0.075, 0.095).rotateY(angle)
      .translate(x + nx * (depth - 0.2), y - height / 2 - 0.025, z + nz * (depth - 0.2)), flare);
    batch.add(new BoxGeometry(width + 0.22, 0.14, 0.23).rotateY(angle).translate(x, y + height / 2 + 0.03, z), brass);
    if (mounted) {
      const entryWidth = width * 0.77;
      batch.add(new BoxGeometry(entryWidth, 2.3, 0.16).rotateY(angle).translate(x + nx * 0.03, 1.18, z + nz * 0.03), entranceGlass);
      for (const fraction of [-0.5, -0.17, 0.17, 0.5]) {
        const rail = fraction * entryWidth;
        batch.add(new BoxGeometry(0.085, 2.36, 0.09).rotateY(angle)
          .translate(x + nx * 0.13 + nz * rail, 1.18, z + nz * 0.13 - nx * rail), brass);
      }
    }
  }
  if (!mounted) {
    for (const side of [-1, 1]) {
      const offset = width * 0.34 * side;
      batch.add(new BoxGeometry(0.14, y, 0.14).translate(x + nz * offset, y / 2, z - nx * offset), iron);
    }
  }
}

export interface PlaceSignLayer {
  update(x: number, z: number, range: number, dark: number): void;
  dispose(): void;
}

export function addPlaceSigns(chunk: Chunk, streets: Streetscape, group: Group): PlaceSignLayer | undefined {
  if (!chunk.places?.length && !chunk.buildings.length) return;
  const footprints = indexFootprints(chunk.buildings);
  const occupied = new Map<string, [number, number][]>();
  const ordered = (chunk.places ?? []).map(place => ({ place, road: streets.roadAt(...place.point, 38) }))
    .sort((a, b) => placeKinds[b.place.kind].rank - placeKinds[a.place.kind].rank
      || (a.road?.clearance ?? 100) - (b.road?.clearance ?? 100));
  const boards: Mounted[] = [];
  const signed = new Set<number>();
  for (const { place } of ordered) {
    if (boards.length >= limit) break;
    const selected = frontage(place, footprints, streets, occupied);
    const board = selected?.board ?? (place.kind === 'shop' || place.kind === 'food' ? undefined : nearbySign(place, streets));
    if (!board || boards.some(other => Math.hypot(other.x - board.x, other.z - board.z) < 1.4)) continue;
    boards.push(board);
    if (selected) signed.add(selected.id);
  }
  for (const [id, area] of chunk.buildings.entries()) {
    if (boards.length >= limit) break;
    if (signed.has(id) || !renderedRoofHeights.has(area) || area.name && !area.commercial) continue;
    const { minX, minZ, maxX, maxZ } = footprintBounds(area.rings[0]);
    const point: Point = [(minX + maxX) / 2, (minZ + maxZ) / 2];
    const seed = variation(Math.round(point[0]) + chunk.x * 1000, Math.round(point[1]) + chunk.z * 1000);
    const size = (maxX - minX) * (maxZ - minZ);
    if (!area.commercial && (size < 45 || size > 780 || seed % 7 !== 0)) continue;
    if (ordered.some(({ place }) => (place.kind === 'shop' || place.kind === 'food')
      && areaContains(area, ...place.point))) continue;
    const [name, te, kind] = localStores[seed % localStores.length];
    const selected = frontage({ name: area.name || name, te: area.name ? undefined : te,
      kind: area.name ? 'shop' : kind, point }, footprints, streets, occupied, { area, id });
    if (selected && !boards.some(other => Math.hypot(other.x - selected.board.x, other.z - selected.board.z) < 2.5)) {
      boards.push(selected.board);
    }
  }
  if (!boards.length) return;
  const canvas = pool.pop() ?? document.createElement('canvas');
  canvas.width = slotWidth * columns;
  canvas.height = Math.ceil(boards.length / columns) * slotHeight;
  const ctx = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const materials = [0.12, 0.55].map(emissiveIntensity =>
    new MeshStandardMaterial({ map, emissiveMap: map, emissive: new Color(0xffc490), emissiveIntensity, roughness: 0.77 }));
  const sections = new Map<string, {
    positions: number[]; normals: number[]; tex: number[]; cinema: boolean; x: number; z: number; trim: GeometryBatch;
  }>();
  boards.forEach((board, index) => {
    drawLabel(ctx, board, index);
    const { x, z, y, nx, nz, width, height } = board;
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const cinema = board.place.kind === 'cinema';
    const key = `${cx}:${cz}:${cinema}`;
    let section = sections.get(key);
    if (!section) {
      section = { positions: [], normals: [], tex: [], cinema,
        x: (cx + 0.5) * cellSize, z: (cz + 0.5) * cellSize, trim: new GeometryBatch() };
      sections.set(key, section);
    }
    mount(board, section.trim);
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]]) {
      const across = (u - 0.5) * width;
      section.positions.push(x + nz * across, y + (v - 0.5) * height, z - nx * across);
      section.normals.push(nx, 0, nz);
      section.tex.push((index % columns * slotWidth + 2 + u * (slotWidth - 4)) / canvas.width,
        1 - (Math.floor(index / columns) * slotHeight + 2 + (1 - v) * (slotHeight - 4)) / canvas.height);
    }
  });
  const meshes = Array.from(sections.values(), section => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(section.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(section.normals, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(section.tex, 2));
    const mesh = new Mesh(geometry, materials[Number(section.cinema)]);
    const assembly = new Group();
    assembly.name = 'Mounted place signs and shopfronts';
    assembly.add(mesh);
    section.trim.finish(assembly);
    assembly.visible = false;
    group.add(assembly);
    return { assembly, x: section.x, z: section.z };
  });
  return {
    update(x, z, range, dark) {
      for (const item of meshes) item.assembly.visible = Math.hypot(item.x - x, item.z - z) < range + 85;
      materials[0].emissiveIntensity = 0.1 + dark * 1.25;
      materials[1].emissiveIntensity = 0.26 + dark * 2.65;
      flare.emissiveIntensity = 0.08 + dark * 4.2;
      shopGlass.emissiveIntensity = 0.025 + dark * 0.76;
    },
    dispose() {
      map.dispose();
      materials.forEach(material => material.dispose());
      if (pool.length < 9) pool.push(canvas);
    },
  };
}
