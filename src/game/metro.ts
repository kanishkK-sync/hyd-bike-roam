import type { Chunk } from './chunk';
export { metroStations } from './metro-network.mjs';

export function stationTrack(chunk: Chunk, x: number, z: number) {
  let distance = 65 ** 2;
  let hit: { angle: number; elevation: number } | undefined;
  for (const rail of chunk.metro) {
    if (rail.class === 'rail') continue;
    for (let i = 1; i < rail.points.length; i++) {
      const [ax, az] = rail.points[i - 1];
      const [bx, bz] = rail.points[i];
      const dx = bx - ax;
      const dz = bz - az;
      const length = dx * dx + dz * dz;
      if (!length) continue;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length));
      const score = (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
      if (score >= distance) continue;
      distance = score;
      hit = { angle: -Math.atan2(dz, dx), elevation: rail.elevation ?? 8 };
    }
  }
  return hit;
}
