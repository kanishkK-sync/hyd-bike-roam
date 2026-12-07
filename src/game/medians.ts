import { BoxGeometry, DodecahedronGeometry, MeshStandardMaterial } from 'three';
import type { BarrierGrid } from './barriers';
import type { Chunk, LineFeature } from './chunk';
import { chunkSize } from './geography.mjs';
import { GeometryBatch, palette } from './geometry';
import { arterialClass } from './road-classes.mjs';
import { variation, type Streetscape } from './streetscape';

const turf = new MeshStandardMaterial({ color: 0x778856, roughness: 1 });
const foliage = new MeshStandardMaterial({ color: 0x526b3e, roughness: 1 });

export type StreetlightPlacement = [x: number, z: number, angle: number, scale: number];

export function medianWidth(road: LineFeature, streets: Streetscape) {
  if (road.elevation || !arterialClass.test(road.class)) return 0;
  const { width, pair, spacing = 0 } = streets.carriageway(road);
  if (pair) {
    const gap = spacing - (width + streets.carriageway(pair).width) / 2;
    return gap >= 0.79 ? Math.min(2.4, gap - 0.34) : 0;
  }
  return road.oneWay ? 0 : road.class === 'secondary' ? 0.95 : 1.65;
}

export function addMedians(chunk: Chunk, streets: Streetscape, batch: GeometryBatch, barriers: BarrierGrid,
  lights: StreetlightPlacement[]) {
  const order = new Map(chunk.roads.map((road, index) => [road, index]));
  for (const road of chunk.roads) {
    const { width, innerSide, pair, spacing } = streets.carriageway(road);
    if (pair && streets.carriageway(pair).pair === road && order.get(pair)! < order.get(road)!) continue;
    const divider = medianWidth(road, streets);
    if (!divider) continue;
    const pairWidth = pair ? streets.carriageway(pair).width : width;
    const offset = innerSide * ((spacing ?? 0) / 2 + (width - pairWidth) / 4);
    addMedian(chunk, road, streets, batch, barriers, offset, divider, lights, pair);
  }
}

function addMedian(chunk: Chunk, road: LineFeature, streets: Streetscape, batch: GeometryBatch, barriers: BarrierGrid,
  offset: number, width: number, lights: StreetlightPlacement[], pair?: LineFeature) {
  const [firstX, firstZ] = road.points[0];
  const [lastX, lastZ] = road.points[road.points.length - 1];
  const atSeam = (x: number, z: number) => Math.min(x, z, chunkSize - x, chunkSize - z) < 0.02;
  const leaveStart = atSeam(firstX, firstZ) ? 1.5 : 8;
  const leaveEnd = atSeam(lastX, lastZ) ? 1.5 : 8;
  const lengths = road.points.slice(1).map(([x, z], i) => Math.hypot(x - road.points[i][0], z - road.points[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total < 24) return;
  let previous = 0;
  const base = 0.17;
  const curb = 0.29;

  for (const [i, length] of lengths.entries()) {
    const [ax, az] = road.points[i];
    const [bx, bz] = road.points[i + 1];
    const begin = Math.max(0, leaveStart - previous);
    const end = Math.min(length, total - leaveEnd - previous);
    const start = previous;
    previous += length;
    if (end - begin < 0.65) continue;
    const dx = (bx - ax) / length;
    const dz = (bz - az) / length;
    const x = ax + dz * offset;
    const z = az - dx * offset;
    const rotation = -Math.atan2(dz, dx);
    let from: number | undefined;
    const steps = Math.ceil((end - begin) / 2.5);
    const stepLength = (end - begin) / steps;
    for (let step = 0; step <= steps; step++) {
      const t = begin + stepLength * step;
      const px = x + dx * (t + stepLength / 2);
      const pz = z + dz * (t + stepLength / 2);
      const open = step === steps || streets.roadAt(px, pz, width / 2 + 2.5 + stepLength / 2, road, pair)
        || (pair && (!streets.roadAt(px, pz, 3.2, undefined, undefined, candidate => candidate === pair)
          || streets.roadAt(px, pz, width / 2 + 0.1, undefined, undefined, candidate => candidate === pair || candidate === road)));
      if (!open) {
        from ??= t;
      } else if (from !== undefined) {
        if (t - from > 1.15) {
          const mx = x + dx * (from + t) / 2;
          const mz = z + dz * (from + t) / 2;
          batch.add(new BoxGeometry(t - from, curb, width)
            .rotateY(rotation).translate(mx, base + curb / 2, mz), palette.divider);
          batch.add(new BoxGeometry(t - from - 0.22, 0.033, width - 0.24)
            .rotateY(rotation).translate(mx, base + curb + 0.007, mz), turf);
          if (width > 1.08) {
            for (let distance = Math.ceil((from + start + 1) / 17) * 17; distance < t + start - 1; distance += 17) {
              const along = distance - start;
              const sx = x + dx * along, sz = z + dz * along;
              const seed = variation(Math.round(sx) + chunk.x * 1000, Math.round(sz) + chunk.z * 1000);
              if (distance % 51 === 0) {
                const side = distance % 102 === 0 ? 1 : -1;
                lights.push([sx, sz, Math.atan2(dx * side, dz * side), 1]);
              } else if (seed % 4 === 0) {
                batch.add(new BoxGeometry(1.5, 0.13, 0.82).rotateY(rotation).translate(sx, 0.53, sz), palette.sidewalkEdge);
                for (const shift of [-0.43, 0, 0.43]) {
                  batch.add(new DodecahedronGeometry(0.36).scale(1.35, 0.78, 0.9).rotateY(rotation)
                    .translate(sx + dx * shift, 0.76, sz + dz * shift), foliage);
                }
              }
            }
          }
          barriers.add({ ax: x + dx * from, az: z + dz * from, ay: 0,
            bx: x + dx * t, bz: z + dz * t, by: 0, radius: width / 2, height: 0.86 });
          const skirtX = dz * width / 2;
          const skirtZ = -dx * width / 2;
          batch.contact(x + dx * from + skirtX, z + dz * from + skirtZ,
            x + dx * t + skirtX, z + dz * t + skirtZ, 0.202, 0.48, 0.35);
          batch.contact(x + dx * t - skirtX, z + dz * t - skirtZ,
            x + dx * from - skirtX, z + dz * from - skirtZ, 0.202, 0.48, 0.35);
        }
        from = undefined;
      }
    }
  }
}
