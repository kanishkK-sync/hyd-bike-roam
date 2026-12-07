import type { Point } from './chunk';
import type { RouteRequest, RouteResponse } from './road-graph';

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class Navigation {
  waypoint?: Point;
  path: Point[] = [];
  projection?: Point;
  segment = 0;
  remaining?: number;
  status = '';
  private worker?: Worker;
  private pending = false;
  private id = 0;
  private origin?: Point;
  private suffix: number[] = [];
  private nextUpdate = 0;

  set(waypoint: Point, current: Point) {
    this.clear();
    this.waypoint = waypoint;
    this.plan(current);
  }

  clear() {
    this.id++;
    this.waypoint = undefined;
    this.path = [];
    this.projection = undefined;
    this.remaining = undefined;
    this.segment = 0;
    this.pending = false;
    this.origin = undefined;
    this.status = '';
  }

  relocate(current: Point) {
    if (this.waypoint) this.set(this.waypoint, current);
  }

  private plan(current: Point) {
    if (!this.waypoint || this.pending) return;
    this.pending = true;
    this.status = this.path.length ? 'Rerouting…' : 'Calculating route…';
    this.origin = current;
    if (!this.worker) {
      this.worker = new Worker(new URL('./route.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<RouteResponse>) => this.accept(data);
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = undefined;
        this.accept({ id: this.id, error: 'The local routing worker could not start.' });
      };
    }
    this.worker.postMessage({
      id: ++this.id,
      graphUrl: new URL(`${import.meta.env.BASE_URL}chunks/routes.bin`, location.href).href,
      start: current,
      waypoint: this.waypoint,
    } satisfies RouteRequest);
  }

  private accept(result: RouteResponse) {
    if (result.id !== this.id || !this.waypoint) return;
    this.pending = false;
    this.path = result.path ?? [];
    this.projection = this.path[0];
    this.segment = 0;
    this.suffix = new Array<number>(this.path.length).fill(0);
    for (let i = this.path.length - 2; i >= 0; i--) {
      this.suffix[i] = this.suffix[i + 1] + distance(this.path[i], this.path[i + 1]);
    }
    this.remaining = this.suffix[0];
    this.status = result.error ?? '';
    this.nextUpdate = 0;
  }

  update(current: Point, time: number) {
    if (!this.waypoint || time < this.nextUpdate) return;
    this.nextUpdate = time + 165;
    if (!this.path.length) {
      if (this.origin && distance(current, this.origin) > 45) this.plan(current);
      return;
    }
    let best = Infinity;
    let projection = this.path[this.segment];
    let segment = this.segment;
    for (let i = Math.max(0, this.segment - 10); i < Math.min(this.path.length - 1, this.segment + 65); i++) {
      const a = this.path[i];
      const b = this.path[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = dx * dx + dz * dz;
      const t = length ? Math.max(0, Math.min(1, ((current[0] - a[0]) * dx + (current[1] - a[1]) * dz) / length)) : 0;
      const point: Point = [a[0] + t * dx, a[1] + t * dz];
      const gap = distance(point, current);
      if (gap >= best) continue;
      best = gap;
      projection = point;
      segment = i;
    }
    this.segment = segment;
    this.projection = projection;
    this.remaining = best + distance(projection, this.path[segment + 1]) + this.suffix[segment + 1];
    if (this.remaining < 12) {
      const offset = distance(this.path[this.path.length - 1], this.waypoint);
      this.status = offset > 24 ? 'Road access reached' : 'Waypoint reached';
    } else if (best > 32 && this.origin && distance(current, this.origin) > 26) {
      this.plan(current);
    } else if (!this.pending) {
      this.status = '';
    }
  }

  get label() {
    if (this.status) return this.status;
    if (this.remaining === undefined) return 'No waypoint';
    return this.remaining >= 1000 ? `${(this.remaining / 1000).toFixed(2)} km remaining` : `${Math.round(this.remaining)} m remaining`;
  }
}
