import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, MeshStandardMaterial,
} from 'three';
import type { GeometryBatch } from './geometry';
import type { BarrierGrid } from './barriers';
import { roadWidth, type LineFeature } from './chunk';
import { polish } from './surface-polish';

export type DeckSample = [x: number, z: number, elevation: number, merge: number];
export type DeckRecord = [roadIndex: number, roadClass: string, samples: DeckSample[]];
export type DeckIndex = Record<string, DeckRecord[]>;

const concrete = polish(new MeshStandardMaterial({ color: 0xaca99c, roughness: 0.88 }), 'concrete');
const fascia = polish(new MeshStandardMaterial({ color: 0x77796f, roughness: 0.9 }), 'concrete');
const cap = polish(new MeshStandardMaterial({ color: 0xc9c5b5, roughness: 0.82 }), 'concrete');
const paint = new MeshStandardMaterial({ color: 0xd4cbac });
const asphalt = polish(new MeshStandardMaterial({ color: 0x4a4b46, roughness: 0.89 }), 'asphalt');
const rideHeight = 0.19;

// Indexed readers share these samples with road-height queries and collision.
function edge(samples: DeckSample[], i: number, offset: number) {
  const p = samples[i];
  const a = samples[Math.max(0, i - 1)];
  const b = samples[Math.min(i + 1, samples.length - 1)];
  const blend = (x: number, z: number) => Math.hypot(x, z) || 1;
  const l1 = blend(p[0] - a[0], p[1] - a[1]);
  const l2 = blend(b[0] - p[0], b[1] - p[1]);
  const nx = (p[1] - a[1]) / l1 + (b[1] - p[1]) / l2;
  const nz = (a[0] - p[0]) / l1 + (p[0] - b[0]) / l2;
  const scale = blend(nx, nz);
  return [p[0] + offset * nx / scale, p[2] + rideHeight, p[1] + offset * nz / scale];
}

function quad(vertices: number[], a: number[], b: number[], c: number[], d: number[]) {
  vertices.push(...a, ...b, ...c, ...c, ...b, ...d);
}

const raise = ([x, y, z]: number[], amount: number) => [x, y + amount, z];

function geometry(vertices: number[]) {
  const mesh = new BufferGeometry();
  mesh.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  mesh.computeVertexNormals();
  return mesh;
}

export function drawDeck(
  batch: GeometryBatch,
  samples: DeckSample[],
  road: Pick<LineFeature, 'class'>,
  barriers?: BarrierGrid,
  distant = false,
) {
  const width = roadWidth(road) / 2;
  const slab: number[] = [];
  const deck: number[] = [];
  const walls: number[] = [];
  const caps: number[] = [];
  const lines: number[] = [];
  const buildingStep = distant ? 52 : 27;
  let pierDistance = 19;
  let dashDistance = 4;
  for (let i = 1; i < samples.length; i++) {
    const earlier = i - 1;
    const leftA = edge(samples, earlier, width);
    const rightA = edge(samples, earlier, -width);
    const leftB = edge(samples, i, width);
    const rightB = edge(samples, i, -width);
    quad(deck, leftA, rightA, leftB, rightB);
    const [ax, az, ay, mergeA] = samples[earlier];
    const [bx, bz, by, mergeB] = samples[i];
    const length = Math.hypot(bx - ax, bz - az);
    if (!length) continue;
    if (Math.max(ay, by) > 0.29) {
      quad(slab, leftA, leftB, raise(leftA, -0.74), raise(leftB, -0.74));
      quad(slab, rightB, rightA, raise(rightB, -0.74), raise(rightA, -0.74));
      quad(slab, raise(rightA, -0.74), raise(leftA, -0.74), raise(rightB, -0.74), raise(leftB, -0.74));
    }
    if (!mergeA && !mergeB && Math.max(ay, by) > 0.42) {
      for (const side of [-1, 1]) {
        const outerA = side === 1 ? leftA : rightA;
        const outerB = side === 1 ? leftB : rightB;
        const innerA = edge(samples, earlier, side * (width - 0.32));
        const innerB = edge(samples, i, side * (width - 0.32));
        const topA = Math.min(0.95, ay / 1.1);
        const topB = Math.min(0.95, by / 1.1);
        const outside = [outerA, outerB, raise(outerA, topA), raise(outerB, topB)];
        const inside = [innerB, innerA, raise(innerB, topB), raise(innerA, topA)];
        if (side < 0) quad(walls, outside[0], outside[1], outside[2], outside[3]);
        else quad(walls, outside[1], outside[0], outside[3], outside[2]);
        if (side < 0) quad(walls, inside[0], inside[1], inside[2], inside[3]);
        else quad(walls, inside[1], inside[0], inside[3], inside[2]);
        const top = [raise(outerA, topA), raise(innerA, topA), raise(outerB, topB), raise(innerB, topB)];
        if (side > 0) quad(caps, top[0], top[1], top[2], top[3]);
        else quad(caps, top[1], top[0], top[3], top[2]);
        const a = edge(samples, earlier, side * (width - 0.16));
        const b = edge(samples, i, side * (width - 0.16));
        barriers?.add({ ax: a[0], az: a[2], ay, bx: b[0], bz: b[2], by, radius: 0.16, height: Math.max(topA, topB) });
      }
    }
    for (; pierDistance < length; pierDistance += buildingStep) {
      const t = pierDistance / length;
      const height = ay + (by - ay) * t - 0.64;
      if (height < 1.65) continue;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const angle = Math.atan2(bx - ax, bz - az);
      batch.add(new BoxGeometry(distant ? 1.9 : 1.55, height, 1.9).rotateY(angle).translate(x, height / 2, z), concrete);
      if (!distant) batch.add(new BoxGeometry(width * 1.36, 0.57, 2.35).rotateY(angle).translate(x, height - 0.03, z), fascia);
    }
    pierDistance -= length;
    if (!distant) {
      for (; dashDistance < length; dashDistance += 9) {
        const start = dashDistance / length;
        const end = Math.min(1, start + 2.8 / length);
        if ((end - start) * length < 0.65) continue;
        const point = (t: number, side: number) => [
          ax + (bx - ax) * t + (bz - az) / length * side * 0.075,
          ay + (by - ay) * t + rideHeight + 0.022,
          az + (bz - az) * t - (bx - ax) / length * side * 0.075,
        ];
        quad(lines, point(start, 1), point(start, -1), point(end, 1), point(end, -1));
      }
      dashDistance -= length;
    }
  }
  for (const [vertices, material] of [[deck, asphalt], [slab, fascia], [walls, concrete], [caps, cap], [lines, paint]] as const) {
    if (vertices.length) batch.add(geometry(vertices), material);
  }
}

export function createDeckShell(records: DeckRecord[], batch: GeometryBatch, group: Group) {
  for (const [, roadClass, samples] of records) drawDeck(batch, samples, { class: roadClass }, undefined, true);
  batch.finish(group, false);
}
