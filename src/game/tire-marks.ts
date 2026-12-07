import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicMaterial } from 'three';
import type { Bike } from './bike';

const capacity = 800;
type TrackPoint = [x: number, y: number, z: number];

export class TireMarks {
  private readonly geometry = new BufferGeometry();
  private readonly vertices = new BufferAttribute(new Float32Array(capacity * 18), 3).setUsage(DynamicDrawUsage);
  private readonly colors = new BufferAttribute(new Float32Array(capacity * 24), 4).setUsage(DynamicDrawUsage);
  readonly mesh = new Mesh(this.geometry, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  private previous?: TrackPoint;
  private index = 0;
  private count = 0;

  constructor() {
    this.geometry.setAttribute('position', this.vertices);
    this.geometry.setAttribute('color', this.colors);
    this.geometry.setDrawRange(0, 0);
    this.mesh.frustumCulled = false;
  }

  update(bike: Bike, paved: boolean) {
    if (!paved || bike.tireSlip < 0.3 || bike.speed < 8) {
      this.previous = undefined;
      return;
    }
    const offset = 0.74;
    const { x, y, z } = bike.body.position;
    const next: TrackPoint = [x - Math.sin(bike.heading) * offset, y + 0.024, z - Math.cos(bike.heading) * offset];
    const previous = this.previous;
    if (!previous) {
      this.previous = next;
      return;
    }
    const dx = next[0] - previous[0];
    const dz = next[2] - previous[2];
    const distance = Math.hypot(dx, dz);
    if (distance < 0.6) return;
    this.previous = next;
    if (distance > 9 || Math.abs(next[1] - previous[1]) > 1.8) return;
    const r = (0.05 + bike.tireSlip * 0.042) / distance;
    const corners = (p: TrackPoint, side: number): TrackPoint => [p[0] + dz * r * side, p[1], p[2] - dx * r * side];
    const a = corners(previous, 1);
    const b = corners(previous, -1);
    const c = corners(next, 1);
    const d = corners(next, -1);
    const i = this.index * 6;
    for (const [j, [x, y, z]] of [a, b, c, c, b, d].entries()) {
      this.vertices.setXYZ(i + j, x, y, z);
      this.colors.setXYZW(i + j, 0.029, 0.023, 0.019, bike.tireSlip * 0.42);
    }
    this.vertices.addUpdateRange(i * 3, 18);
    this.colors.addUpdateRange(i * 4, 24);
    this.vertices.needsUpdate = this.colors.needsUpdate = true;
    this.index = (this.index + 1) % capacity;
    this.count = Math.min(capacity, this.count + 1);
    this.geometry.setDrawRange(0, this.count * 6);
  }
}
