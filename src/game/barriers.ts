export interface Barrier {
  ax: number; az: number; ay: number;
  bx: number; bz: number; by: number;
  radius: number;
  height: number;
}

export interface BarrierHit {
  t: number; nx: number; nz: number;
}

const bikeRadius = 0.31;
const size = 24;
const cell = (value: number) => Math.floor(value / size);
const key = (x: number, z: number) => `${x}:${z}`;

export class BarrierGrid {
  private readonly cells = new Map<string, Barrier[]>();

  add(barrier: Barrier) {
    const { ax, az, bx, bz, radius } = barrier;
    const reach = radius + bikeRadius;
    for (let x = cell(Math.min(ax, bx) - reach); x <= cell(Math.max(ax, bx) + reach); x++) {
      for (let z = cell(Math.min(az, bz) - reach); z <= cell(Math.max(az, bz) + reach); z++) {
        const id = key(x, z);
        const list = this.cells.get(id);
        if (list) list.push(barrier);
        else this.cells.set(id, [barrier]);
      }
    }
  }

  sweep(x: number, z: number, y: number, dx: number, dz: number, limit = 1): BarrierHit | undefined {
    let closest: BarrierHit | undefined;
    for (let cx = cell(Math.min(x, x + dx)); cx <= cell(Math.max(x, x + dx)); cx++) {
      for (let cz = cell(Math.min(z, z + dz)); cz <= cell(Math.max(z, z + dz)); cz++) {
        const list = this.cells.get(key(cx, cz));
        if (!list) continue;
        for (const barrier of list) {
          const hit = sweepBarrier(barrier, x, z, y, dx, dz, closest?.t ?? limit);
          if (hit) closest = hit;
        }
      }
    }
    return closest;
  }

  occupied(x: number, z: number, y: number) {
    return this.cells.get(key(cell(x), cell(z)))?.some(wall => {
      const dx = wall.bx - wall.ax;
      const dz = wall.bz - wall.az;
      const denominator = dx * dx + dz * dz;
      if (!denominator) return false;
      const t = Math.max(0, Math.min(1, ((x - wall.ax) * dx + (z - wall.az) * dz) / denominator));
      const base = wall.ay + (wall.by - wall.ay) * t;
      return y >= base - 0.2 && y <= base + wall.height + 0.2
        && Math.hypot(x - wall.ax - dx * t, z - wall.az - dz * t) < wall.radius + bikeRadius;
    }) ?? false;
  }
}

export function sweepBarrier(wall: Barrier, x: number, z: number, y: number, dx: number, dz: number, limit = 1) {
  const { ax, az, bx, bz, ay, by, height } = wall;
  const length = Math.hypot(bx - ax, bz - az);
  if (length < 0.001 || y < Math.min(ay, by) - 0.75 || y > Math.max(ay, by) + height + 0.4) return;
  const ux = (bx - ax) / length;
  const uz = (bz - az) / length;
  const radius = wall.radius + bikeRadius;
  const across = (x - ax) * uz - (z - az) * ux;
  const along = (x - ax) * ux + (z - az) * uz;
  const acrossSpeed = dx * uz - dz * ux;
  const alongSpeed = dx * ux + dz * uz;
  let best: BarrierHit | undefined;

  function contact(t: number, station: number, nx: number, nz: number) {
    if (t < -0.001 || t > limit || t >= (best?.t ?? Infinity) || dx * nx + dz * nz >= -0.00001) return;
    const base = ay + (by - ay) * station / length;
    if (y < base - 0.75 || y > base + height + 0.4) return;
    best = { t: Math.max(0, t), nx, nz };
  }

  if (Math.abs(acrossSpeed) > 0.00001) {
    const side = across < 0 ? -1 : 1;
    const time = Math.max(0, (side * radius - across) / acrossSpeed);
    const station = along + alongSpeed * time;
    if (station >= 0 && station <= length) contact(time, station, side * uz, -side * ux);
  }
  const velocity = dx * dx + dz * dz;
  if (velocity < 1e-10) return best;
  for (const station of [0, length]) {
    const px = x - ax - ux * station;
    const pz = z - az - uz * station;
    const projection = px * dx + pz * dz;
    const discriminant = projection * projection - velocity * (px * px + pz * pz - radius * radius);
    if (discriminant < 0) continue;
    const t = Math.max(0, (-projection - Math.sqrt(discriminant)) / velocity);
    const nx = px + dx * t;
    const nz = pz + dz * t;
    const scale = Math.hypot(nx, nz);
    if (scale > 0.0001) contact(t, station, nx / scale, nz / scale);
  }
  return best;
}
