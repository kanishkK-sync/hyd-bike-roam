import type { Chunk, Overview, Point } from '../game/chunk';
import { chunkSize, worldBounds } from '../game/geography.mjs';
import type { Navigation } from '../game/navigation';

type Project = (point: Point) => Point;
const widthMeters = worldBounds.max[0] - worldBounds.min[0];
const heightMeters = worldBounds.max[1] - worldBounds.min[1];
const background = '#1b2929';
const lake = '#386c70';
const routeColor = '#b7e978';

function canvasContext(canvas: HTMLCanvasElement) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1, 1.5);
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (!w || !h) return;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  return { ctx, width, height };
}

function trace(ctx: CanvasRenderingContext2D, points: Point[], project: Project, start = 0) {
  for (let i = start; i < points.length; i++) {
    const [x, y] = project(points[i]);
    if (i === start) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function waterArea(ctx: CanvasRenderingContext2D, rings: Point[][], project: Project) {
  ctx.beginPath();
  for (const ring of rings) {
    trace(ctx, ring, project);
    ctx.closePath();
  }
  ctx.fill('evenodd');
}

function marker(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#132123';
  ctx.stroke();
}

function drawRoute(ctx: CanvasRenderingContext2D, project: Project, navigation: Navigation, current: Point, width: number) {
  if (!navigation.waypoint) return;
  const { path, projection, segment, waypoint } = navigation;
  if (projection && path.length >= 2) {
    const end = path[path.length - 1];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(...project(projection));
    for (let i = segment + 1; i < path.length; i++) ctx.lineTo(...project(path[i]));
    ctx.strokeStyle = '#17221a';
    ctx.lineWidth = width + 3;
    ctx.stroke();
    ctx.strokeStyle = routeColor;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(...project(current));
    ctx.lineTo(...project(projection));
    ctx.moveTo(...project(end));
    ctx.lineTo(...project(waypoint));
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const [x, y] = project(waypoint);
  marker(ctx, x, y, 6, routeColor);
}

export class CityMap {
  private zoom = 1;
  private center: Point = [0.5, 0.5];
  private origin?: { id: number; x: number; y: number; center: Point };
  private readonly pins: { element: HTMLButtonElement; point: Point }[] = [];
  private overview?: Overview;
  private clickSeries?: { x: number; y: number; time: number; count: number; timer: number; waypoint: Point };

  constructor(private base: HTMLCanvasElement, private overlay: HTMLCanvasElement,
    private setWaypoint: (point: Point) => void, private spawn: (point: Point) => void) {
    overlay.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      this.origin = { id: event.pointerId, x: event.clientX, y: event.clientY, center: this.center };
      overlay.setPointerCapture(event.pointerId);
    });
    overlay.addEventListener('pointermove', event => {
      const origin = this.origin;
      if (!origin || origin.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5
        && this.center === origin.center) return;
      this.cancelClicks();
      this.setCenter([
        origin.center[0] - (event.clientX - origin.x) / (overlay.clientWidth * this.zoom),
        origin.center[1] - (event.clientY - origin.y) / (overlay.clientHeight * this.zoom),
      ]);
      if (this.zoom > 1) this.drawBase();
    });
    overlay.addEventListener('pointerup', event => {
      if (this.origin?.id === event.pointerId && this.center === this.origin.center
        && Math.hypot(event.clientX - this.origin.x, event.clientY - this.origin.y) < 5) {
        this.clickAt(event.clientX, event.clientY);
      }
      this.origin = undefined;
    });
    overlay.addEventListener('pointercancel', () => {
      this.origin = undefined;
      this.cancelClicks();
    });
    overlay.addEventListener('wheel', event => {
      event.preventDefault();
      const rect = overlay.getBoundingClientRect();
      this.scale(event.deltaY < 0 ? 1.35 : 1 / 1.35, [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]);
    }, { passive: false });
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        this.cancelClicks();
        this.setWaypoint(this.unproject(0.5, 0.5));
      }
      else if (event.key === '+' || event.key === '=') this.scale(1.5);
      else if (event.key === '-') this.scale(1 / 1.5);
      else {
        const delta = 0.12 / this.zoom;
        const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
        const y = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
        if (!x && !y) return;
        this.cancelClicks();
        this.setCenter([this.center[0] + x * delta, this.center[1] + y * delta]);
        this.drawBase();
      }
      event.preventDefault();
    });
    new ResizeObserver(() => this.drawBase()).observe(base);
  }

  cancelClicks() {
    if (this.clickSeries) window.clearTimeout(this.clickSeries.timer);
    this.clickSeries = undefined;
  }

  finishClicks() {
    const waypoint = this.clickSeries?.waypoint;
    this.cancelClicks();
    if (waypoint) this.setWaypoint(waypoint);
  }

  clickAt(x: number, y: number, pin?: Point) {
    const rect = this.overlay.getBoundingClientRect();
    const point = this.unproject((x - rect.left) / rect.width, (y - rect.top) / rect.height);
    const time = performance.now();
    const delay = 360;
    const prior = this.clickSeries;
    const count = prior && time - prior.time <= delay && Math.hypot(x - prior.x, y - prior.y) <= 14
      ? prior.count + 1 : 1;
    this.cancelClicks();
    if (count === 3) {
      this.spawn(point);
      return;
    }
    const timer = window.setTimeout(() => this.finishClicks(), delay);
    this.clickSeries = { x, y, time, count, timer, waypoint: pin ?? point };
  }

  addPin(element: HTMLButtonElement, point: Point) {
    this.pins.push({ element, point });
    this.positionPins();
  }

  setOverview(overview: Overview) {
    this.overview = overview;
    this.drawBase();
  }

  private normalized([x, z]: Point): Point {
    return [((x - worldBounds.min[0]) / widthMeters - this.center[0]) * this.zoom + 0.5,
      ((z - worldBounds.min[1]) / heightMeters - this.center[1]) * this.zoom + 0.5];
  }

  private unproject(x: number, y: number): Point {
    return [worldBounds.min[0] + (this.center[0] + (x - 0.5) / this.zoom) * widthMeters,
      worldBounds.min[1] + (this.center[1] + (y - 0.5) / this.zoom) * heightMeters];
  }

  private setCenter([x, y]: Point) {
    const inset = 0.5 / this.zoom;
    this.center = [Math.max(inset, Math.min(1 - inset, x)), Math.max(inset, Math.min(1 - inset, y))];
  }

  scale(multiplier: number, anchor: Point = [0.5, 0.5]) {
    this.cancelClicks();
    const old = this.zoom;
    this.zoom = Math.max(1, Math.min(10, this.zoom * multiplier));
    this.setCenter([
      this.center[0] + (anchor[0] - 0.5) * (1 / old - 1 / this.zoom),
      this.center[1] + (anchor[1] - 0.5) * (1 / old - 1 / this.zoom),
    ]);
    this.drawBase();
  }

  private positionPins() {
    for (const { element, point } of this.pins) {
      const [x, y] = this.normalized(point);
      element.hidden = x < 0 || x > 1 || y < 0 || y > 1;
      element.style.left = `${x * 100}%`;
      element.style.top = `${y * 100}%`;
    }
  }

  private projection(width: number, height: number): Project {
    return point => {
      const [x, z] = this.normalized(point);
      return [x * width, z * height];
    };
  }

  drawBase() {
    const frame = canvasContext(this.base);
    if (!frame) return;
    const { ctx, width, height } = frame;
    const project = this.projection(width, height);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#293b3b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const [west, north] = this.unproject(0, 0);
    const [east, south] = this.unproject(1, 1);
    for (let x = Math.ceil(west / 2000) * 2000; x < east; x += 2000) {
      ctx.moveTo(...project([x, north]));
      ctx.lineTo(...project([x, south]));
    }
    for (let z = Math.ceil(north / 2000) * 2000; z < south; z += 2000) {
      ctx.moveTo(...project([west, z]));
      ctx.lineTo(...project([east, z]));
    }
    ctx.stroke();
    if (this.overview) {
      ctx.fillStyle = lake;
      for (const rings of this.overview.water) waterArea(ctx, rings, project);
      ctx.beginPath();
      for (const road of this.overview.roads) trace(ctx, road, project);
      ctx.strokeStyle = '#8b9990';
      ctx.lineWidth = Math.min(2.5, 0.75 + this.zoom * 0.16);
      ctx.stroke();
    }
    this.positionPins();
  }

  drawOverlay(current: Point, navigation: Navigation) {
    const frame = canvasContext(this.overlay);
    if (!frame) return;
    const { ctx, width, height } = frame;
    const project = this.projection(width, height);
    ctx.clearRect(0, 0, width, height);
    drawRoute(ctx, project, navigation, current, 3);
    marker(ctx, ...project(current), 4.7, '#93e6e7');
  }
}

export class MinimapView {
  span = 540;
  leadX = 0;
  leadZ = 0;
  private previous?: number;
  private location?: Point;

  follow(current: Point, speed: number, heading: number, time: number) {
    const movement = this.location ? Math.hypot(current[0] - this.location[0], current[1] - this.location[1]) : 0;
    const dt = this.previous === undefined ? 0 : Math.min(0.15, (time - this.previous) / 1000);
    this.previous = time;
    this.location = current;
    const pace = Math.min(1, Math.max(0, (speed - 5) / 91));
    const span = 540 + 940 * pace;
    const lead = 195 * pace;
    const smoothing = movement > 260 ? 1 : 1 - Math.exp(-4.2 * dt);
    this.span += (span - this.span) * smoothing;
    this.leadX += (Math.sin(heading) * lead - this.leadX) * smoothing;
    this.leadZ += (Math.cos(heading) * lead - this.leadZ) * smoothing;
  }
}

export function drawMinimap(canvas: HTMLCanvasElement, current: Point, heading: number, navigation: Navigation,
  chunks: Iterable<Chunk>, view: MinimapView) {
  const frame = canvasContext(canvas);
  if (!frame) return;
  const { ctx, width, height } = frame;
  const scale = width / view.span;
  const east = current[0] + view.leadX;
  const south = current[1] + view.leadZ;
  const radius = view.span / 2;
  const project: Project = ([x, z]) => [width / 2 + (x - east) * scale, height / 2 + (z - south) * scale];
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  for (const tile of chunks) {
    const tx = tile.x * chunkSize;
    const tz = tile.z * chunkSize;
    if (tx > east + radius || tx + chunkSize < east - radius || tz > south + radius || tz + chunkSize < south - radius) continue;
    const local: Project = ([x, z]) => project([x + tx, z + tz]);
    ctx.fillStyle = lake;
    for (const water of tile.water) {
      if ('rings' in water) waterArea(ctx, water.rings, local);
    }
    for (const [pattern, color, lineWidth] of [
      [/^(residential|unclassified|service|living_street|tertiary|road|road_link)$/, '#65756d', 0.86],
      [/^(primary|secondary|trunk|motorway)/, '#a7afa0', 1.7],
    ] as const) {
      ctx.beginPath();
      for (const road of tile.roads) {
        if (!pattern.test(road.class)) continue;
        if (view.span > 900 && /^(service|living_street)$/.test(road.class)
          && !road.points.some(([x, z]) => Math.abs(x + tx - current[0]) < 280 && Math.abs(z + tz - current[1]) < 280)) continue;
        trace(ctx, road.points, local);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }
  drawRoute(ctx, project, navigation, current, 3.5);
  ctx.save();
  ctx.translate(...project(current));
  ctx.rotate(-heading + Math.PI);
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(5.6, 6);
  ctx.lineTo(0, 3.5);
  ctx.lineTo(-5.6, 6);
  ctx.closePath();
  ctx.fillStyle = '#a6f0f0';
  ctx.fill();
  ctx.strokeStyle = '#142025';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}
