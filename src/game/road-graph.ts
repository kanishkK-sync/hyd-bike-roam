import type { Point } from './chunk';

const cellSize = 250;
const maxSnap = 2400;
const cellKey = (x: number, z: number) => (x + 1024) * 4096 + z;
const cell = (value: number) => Math.floor(value / cellSize);

interface Snap {
  a: number;
  b: number;
  fromA: number;
  fromB: number;
  point: Point;
}

export interface RouteRequest {
  id: number;
  graphUrl: string;
  start: Point;
  waypoint: Point;
}

export interface RouteResponse {
  id: number;
  path?: Point[];
  error?: string;
}

class MinHeap {
  private readonly values: { node: number; priority: number }[] = [];

  push(node: number, priority: number) {
    const entry = { node, priority };
    let index = this.values.length;
    this.values.push(entry);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.values[parent].priority <= priority) break;
      this.values[index] = this.values[parent];
      index = parent;
    }
    this.values[index] = entry;
  }

  pop() {
    const first = this.values[0];
    const last = this.values.pop();
    if (!last || !this.values.length) return first;
    let index = 0;
    for (let child = 1; child < this.values.length; child = index * 2 + 1) {
      if (child + 1 < this.values.length && this.values[child + 1].priority < this.values[child].priority) child++;
      if (this.values[child].priority >= last.priority) break;
      this.values[index] = this.values[child];
      index = child;
    }
    this.values[index] = last;
    return first;
  }
}

export class RoadGraph {
  private readonly coordinates: Int32Array;
  private readonly offsets: Uint32Array;
  private readonly targets: Uint32Array;
  private readonly components: Uint32Array;
  private readonly cells = new Map<number, number[]>();
  private readonly costs: Float64Array;
  private readonly parents: Int32Array;
  private readonly visited: Uint8Array;

  constructor(buffer: ArrayBuffer) {
    if (buffer.byteLength < 32) throw new Error('The local routing graph is missing or incomplete.');
    const header = new DataView(buffer);
    const count = header.getUint32(4, true);
    const links = header.getUint32(8, true);
    if (header.getUint32(0, true) !== 0x31525948 || !count || buffer.byteLength !== 28 + (4 * count + links + 1) * 4) {
      throw new Error('Rebuild the local routing graph with npm run build:routes.');
    }
    this.coordinates = new Int32Array(buffer, 28, count * 2);
    this.offsets = new Uint32Array(buffer, 28 + count * 8, count + 1);
    this.targets = new Uint32Array(buffer, 32 + count * 12, links);
    this.components = new Uint32Array(buffer, 32 + count * 12 + links * 4, count);
    this.costs = new Float64Array(count);
    this.parents = new Int32Array(count);
    this.visited = new Uint8Array(count);
    for (let a = 0; a < count; a++) {
      const ax = cell(this.x(a));
      const az = cell(this.z(a));
      for (let i = this.offsets[a]; i < this.offsets[a + 1]; i++) {
        const b = this.targets[i];
        if (b <= a) continue;
        const bx = cell(this.x(b));
        const bz = cell(this.z(b));
        for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) {
          for (let z = Math.min(az, bz); z <= Math.max(az, bz); z++) {
            const key = cellKey(x, z);
            let bucket = this.cells.get(key);
            if (!bucket) this.cells.set(key, bucket = []);
            bucket.push(a, b);
          }
        }
      }
    }
  }

  private x(node: number) { return this.coordinates[node * 2] / 100; }
  private z(node: number) { return this.coordinates[node * 2 + 1] / 100; }
  private distance(node: number, x: number, z: number) {
    return Math.hypot(this.x(node) - x, this.z(node) - z);
  }

  private snap([x, z]: Point, component?: number) {
    const cx = cell(x);
    const cz = cell(z);
    let limit = maxSnap ** 2;
    let best: Snap | undefined;
    for (let ring = 0; ring <= Math.ceil(maxSnap / cellSize); ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const bucket = this.cells.get(cellKey(cx + dx, cz + dz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i += 2) {
            const a = bucket[i];
            const b = bucket[i + 1];
            if (component !== undefined && this.components[a] !== component) continue;
            const ax = this.x(a);
            const az = this.z(a);
            const vx = this.x(b) - ax;
            const vz = this.z(b) - az;
            const length = vx * vx + vz * vz;
            const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / length));
            const rx = ax + t * vx;
            const rz = az + t * vz;
            const distance = (x - rx) ** 2 + (z - rz) ** 2;
            if (distance < limit) {
              limit = distance;
              const meters = Math.sqrt(length);
              best = { a, b, point: [rx, rz], fromA: t * meters, fromB: (1 - t) * meters };
            }
          }
        }
      }
      const edge = Math.min(x - (cx - ring) * cellSize, (cx + ring + 1) * cellSize - x,
        z - (cz - ring) * cellSize, (cz + ring + 1) * cellSize - z);
      if (edge * edge >= limit) break;
    }
    return best;
  }

  route(origin: Point, waypoint: Point): Point[] {
    const start = this.snap(origin);
    if (!start) throw new Error('No drivable road near the bike.');
    const goal = this.snap(waypoint, this.components[start.a]);
    if (!goal) throw new Error('No connected road near this waypoint.');
    if (start.a === goal.a && start.b === goal.b) return [start.point, goal.point];

    const heap = new MinHeap();
    const { costs, parents, visited } = this;
    costs.fill(Infinity);
    visited.fill(0);
    const [gx, gz] = goal.point;
    const [seeds, seedCosts] = [[start.a, start.b], [start.fromA, start.fromB]];
    for (let i = 0; i < seeds.length; i++) {
      const node = seeds[i];
      costs[node] = seedCosts[i];
      parents[node] = -1;
      heap.push(node, costs[node] + this.distance(node, gx, gz));
    }
    let best = Infinity;
    let end = -1;
    for (let current = heap.pop(); current && current.priority < best; current = heap.pop()) {
      const { node } = current;
      if (visited[node]) continue;
      visited[node] = 1;
      if (node === goal.a || node === goal.b) {
        const complete = costs[node] + (node === goal.a ? goal.fromA : goal.fromB);
        if (complete < best) {
          best = complete;
          end = node;
        }
      }
      const x = this.x(node);
      const z = this.z(node);
      for (let i = this.offsets[node]; i < this.offsets[node + 1]; i++) {
        const to = this.targets[i];
        if (visited[to]) continue;
        const cost = costs[node] + this.distance(to, x, z);
        if (cost >= costs[to]) continue;
        costs[to] = cost;
        parents[to] = node;
        heap.push(to, cost + this.distance(to, gx, gz));
      }
    }
    if (end < 0) throw new Error('No connected road near this waypoint.');
    const path: Point[] = [goal.point];
    for (let node = end; node >= 0; node = parents[node]) path.push([this.x(node), this.z(node)]);
    path.push(start.point);
    return path.reverse();
  }
}
