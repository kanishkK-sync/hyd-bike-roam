import {
  BoxGeometry, CylinderGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Object3D,
  SphereGeometry, SpotLight, TorusGeometry,
} from 'three';
import { worldBounds } from './geography.mjs';
import type { RoadHit } from './streamer';
import type { BarrierHit } from './barriers';

const tire = new MeshStandardMaterial({ color: 0x1b2024, roughness: 0.95 });
const painted = new MeshStandardMaterial({ color: 0xe26637, metalness: 0.35, roughness: 0.38 });
const jacket = new MeshStandardMaterial({ color: 0x293e43, roughness: 0.95 });
const metal = new MeshStandardMaterial({ color: 0x899598, metalness: 0.65, roughness: 0.44 });
const glass = new MeshStandardMaterial({ color: 0xffecd0, emissive: 0x4d3a21 });
const brake = new MeshStandardMaterial({ color: 0xeb372f, emissive: 0xa41210 });

const profiles = {
  street: { name: 'Street Bike', top: 36, offRoad: 14, power: 11, brake: 18, lateralGrip: 17, color: 0xe26637 },
  commuter: { name: 'Fast Commuter Bike', top: 70, offRoad: 20, power: 19, brake: 27, lateralGrip: 23, color: 0x48b4b1 },
};
type BikeMode = keyof typeof profiles;

function box(group: Group, material: MeshStandardMaterial, dimensions: [number, number, number], x: number, y: number, z: number) {
  const mesh = new Mesh(new BoxGeometry(...dimensions), material);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

function ellipsoid(group: Group, material: MeshStandardMaterial, scale: [number, number, number], x: number, y: number, z: number) {
  const mesh = new Mesh(new SphereGeometry(1, 10, 7), material);
  mesh.position.set(x, y, z);
  mesh.scale.set(...scale);
  group.add(mesh);
  return mesh;
}

function wheel() {
  const group = new Group();
  const rubber = new Mesh(new TorusGeometry(0.267, 0.066, 7, 20), tire);
  rubber.rotation.y = Math.PI / 2;
  const rim = new Mesh(new CylinderGeometry(0.204, 0.204, 0.065, 16), metal);
  rim.rotation.z = Math.PI / 2;
  group.add(rubber, rim);
  for (const angle of [0, Math.PI / 3, Math.PI * 2 / 3]) {
    box(group, jacket, [0.079, 0.028, 0.38], 0, 0, 0).rotation.x = angle;
  }
  return group;
}

export class Bike {
  readonly body = new Group();
  private readonly lean = new Group();
  private readonly chassis = new Group();
  private readonly rider = new Group();
  private readonly helmet = new Group();
  private readonly front = new Group();
  private readonly fork = new Group();
  private readonly frontWheel = wheel();
  private readonly rearWheel = wheel();
  private readonly livery = painted.clone();
  private readonly commuterTrim = new Group();
  private readonly headMaterial = glass.clone();
  private readonly brakeMaterial = brake.clone();
  private readonly headlight = new SpotLight(0xffe0b3, 0, 78, 0.37, 0.71, 1.28);
  private readonly beamTarget = new Object3D();
  private steer = 0;
  private grip = 1;
  private slide = 0;
  private forkCompression = 0;
  private frontLift = 0;
  private brakeAmount = 0;
  tireSlip = 0;
  braking = false;
  mode: BikeMode = 'street';
  boosting = false;
  heading = Math.PI;
  speed = 0;

  get modelName() { return profiles[this.mode].name; }

  switchMode() {
    this.mode = this.mode === 'street' ? 'commuter' : 'street';
    this.livery.color.setHex(profiles[this.mode].color);
    this.commuterTrim.visible = this.mode === 'commuter';
    this.boosting = false;
  }

  releaseBoost() { this.boosting = false; }

  constructor() {
    this.body.add(this.lean);
    this.lean.add(this.front, this.rearWheel, this.chassis);
    this.chassis.add(this.commuterTrim, this.rider);
    this.commuterTrim.visible = false;
    this.front.add(this.frontWheel, this.fork);
    this.fork.add(this.headlight);
    this.headlight.position.set(0, 0.61, 0.28);
    this.headlight.target = this.beamTarget;
    this.lean.add(this.beamTarget);
    this.front.position.set(0, 0.33, 0.74);
    this.rearWheel.position.set(0, 0.33, -0.75);
    box(this.chassis, metal, [0.35, 0.36, 1.12], 0, 0.53, -0.03);
    ellipsoid(this.chassis, this.livery, [0.26, 0.21, 0.42], 0, 0.86, 0.25);
    box(this.chassis, tire, [0.36, 0.13, 0.69], 0, 0.87, -0.36);
    box(this.chassis, this.livery, [0.33, 0.12, 0.35], 0, 0.74, -0.8);
    box(this.chassis, this.brakeMaterial, [0.24, 0.1, 0.055], 0, 0.78, -1);
    box(this.fork, this.headMaterial, [0.29, 0.15, 0.08], 0, 0.57, 0.25);
    box(this.fork, metal, [0.68, 0.06, 0.06], 0, 0.69, -0.02);
    const fairing = ellipsoid(this.commuterTrim, this.livery, [0.29, 0.24, 0.35], 0, 0.92, 0.63);
    fairing.rotation.x = -0.3;
    box(this.commuterTrim, tire, [0.28, 0.23, 0.055], 0, 1.13, 0.77).rotation.x = 0.42;
    box(this.commuterTrim, this.livery, [0.35, 0.14, 0.38], 0, 0.91, -0.73).rotation.x = 0.13;
    for (const x of [-0.15, 0.15]) {
      box(this.fork, metal, [0.055, 0.55, 0.055], x, 0.31, -0.06).rotation.x = -0.22;
      box(this.front, metal, [0.068, 0.23, 0.066], x, 0.04, 0).rotation.x = -0.22;
      const leg = ellipsoid(this.chassis, jacket, [0.095, 0.26, 0.102], x * 1.5, 0.77, -0.17);
      leg.rotation.x = -0.5;
      const arm = ellipsoid(this.rider, jacket, [0.09, 0.11, 0.33], x * 1.68, 0.25, 0.34);
      arm.rotation.x = 0.45;
    }
    this.rider.position.y = 0.97;
    const torso = ellipsoid(this.rider, jacket, [0.25, 0.32, 0.19], 0, 0.23, -0.12);
    torso.rotation.x = 0.42;
    this.rider.add(this.helmet);
    this.helmet.position.set(0, 0.59, 0.03);
    ellipsoid(this.helmet, painted, [0.152, 0.173, 0.175], 0, 0, 0);
    ellipsoid(this.helmet, tire, [0.141, 0.063, 0.09], 0, 0.02, 0.137);
    this.body.traverse(piece => {
      if (piece instanceof Mesh) {
        piece.castShadow = true;
        piece.receiveShadow = true;
      }
    });
  }

  updateLights(night: number, dt: number) {
    this.brakeAmount = MathUtils.damp(this.brakeAmount, this.braking ? 1 : 0, 17, dt);
    this.brakeMaterial.emissiveIntensity = 0.36 + night * 1.35 + this.brakeAmount * 3.2;
    this.headMaterial.emissiveIntensity = 0.14 + night * 4.1;
    this.headlight.visible = night > 0.025;
    this.headlight.intensity = night * 335;
    this.beamTarget.position.set(Math.sin(this.front.rotation.y) * 11, -0.39 + this.frontLift * 0.5, 33);
  }

  place(x: number, z: number, road?: RoadHit, keepDirection = false) {
    if (road) {
      const opposing = keepDirection && Math.cos(road.heading - this.heading) < 0;
      this.heading = road.heading + (opposing ? Math.PI : 0);
    }
    this.body.position.set(road?.x ?? x, (road?.elevation ?? 0) + 0.19, road?.z ?? z);
    this.body.rotation.y = this.heading;
    this.lean.rotation.z = 0;
    this.front.rotation.y = 0;
    this.front.position.y = 0.33;
    this.chassis.position.y = this.chassis.rotation.x = this.fork.position.y = 0;
    this.rider.rotation.z = this.rider.rotation.x = this.helmet.rotation.y = this.helmet.rotation.z = 0;
    this.frontLift = this.forkCompression = this.slide = this.tireSlip = this.brakeAmount = 0;
    this.braking = false;
    this.steer = 0;
    this.grip = road ? 1 : 0;
    this.speed = 0;
    this.releaseBoost();
  }

  update(dt: number, keys: Set<string>, sampleRoad: (x: number, z: number, height: number) => RoadHit | undefined,
    sweep?: (x: number, z: number, elevation: number, dx: number, dz: number) => BarrierHit | undefined) {
    const throttle = keys.has('KeyW') || keys.has('ArrowUp');
    const braking = keys.has('KeyS') || keys.has('ArrowDown') || keys.has('Space');
    this.braking = braking;
    const steering = Number(keys.has('KeyA') || keys.has('ArrowLeft'))
      - Number(keys.has('KeyD') || keys.has('ArrowRight'));
    const current = this.body.position;
    const road = sampleRoad(current.x, current.z, current.y - 0.19);
    const onRoad = road && road.distance < road.width / 2 + 0.6;
    this.grip = MathUtils.damp(this.grip, onRoad ? 1 : 0, onRoad ? 15 : 6.5, dt);
    const profile = profiles[this.mode];
    this.boosting = this.mode === 'commuter' && throttle && !braking && this.grip > 0.67
      && (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyE'));
    const topSpeed = this.boosting ? 96 : profile.top;
    const maxSpeed = MathUtils.lerp(profile.offRoad, topSpeed, this.grip);
    const drag = MathUtils.lerp(2.7, 0.32, this.grip) + this.speed * 0.017;
    const power = (profile.power + (this.boosting ? 15 : 0)) * MathUtils.lerp(0.58, 1, this.grip);
    const drive = throttle && this.speed < maxSpeed
      ? (power - drag) * MathUtils.clamp((maxSpeed - this.speed) / (topSpeed * 0.15), 0, 1)
      : -drag;
    const oldSpeed = this.speed;
    const acceleration = braking ? -profile.brake * (1 + this.speed / 155) : drive;
    this.speed = Math.max(0, this.speed + acceleration * dt);
    if (this.speed > maxSpeed) this.speed = MathUtils.damp(this.speed, maxSpeed, 1.7, dt);
    this.steer = MathUtils.damp(this.steer, steering, MathUtils.lerp(11, 4.5, Math.min(this.speed / 90, 1)), dt);
    const moving = Math.min(1, this.speed / 5);
    const yawLimit = Math.min(1.62 / (1 + this.speed / 24), profile.lateralGrip / Math.max(1, this.speed));
    const turnRate = this.steer * moving * yawLimit;
    this.heading += turnRate * dt;
    const load = Math.abs(turnRate * this.speed) / (profile.lateralGrip * MathUtils.lerp(0.52, 1, this.grip));
    const scrub = MathUtils.smoothstep(load, 0.72, 1.14) * MathUtils.smoothstep(this.speed, 7, 22);
    const lockup = braking ? MathUtils.smoothstep(oldSpeed, 19, 47) * (0.16 + scrub * 0.85) : 0;
    this.tireSlip = MathUtils.damp(this.tireSlip, Math.min(1, scrub * 0.83 + lockup), 10, dt);
    this.slide = MathUtils.damp(this.slide, this.steer * this.tireSlip * 0.11, 8, dt);
    const travel = (oldSpeed + this.speed) * dt / 2;
    let dx = Math.sin(this.heading - this.slide) * travel;
    let dz = Math.cos(this.heading - this.slide) * travel;
    let x = current.x;
    let z = current.z;
    for (let contact = 0; contact < 3; contact++) {
      const hit = sweep?.(x, z, current.y - 0.19, dx, dz);
      if (!hit) {
        x += dx;
        z += dz;
        break;
      }
      const fraction = Math.max(0, hit.t - 0.005);
      x += dx * fraction + hit.nx * 0.012;
      z += dz * fraction + hit.nz * 0.012;
      const length = Math.hypot(dx, dz);
      const normal = dx * hit.nx + dz * hit.nz;
      this.speed *= Math.max(0.16, 1 - 0.73 * Math.abs(normal) / Math.max(0.001, length));
      dx = (dx - normal * hit.nx) * (1 - hit.t);
      dz = (dz - normal * hit.nz) * (1 - hit.t);
      if (Math.hypot(dx, dz) < 0.003) break;
      const delta = Math.atan2(dx, dz) - this.heading;
      this.heading += Math.atan2(Math.sin(delta), Math.cos(delta)) * 0.32;
    }
    current.x = MathUtils.clamp(x, worldBounds.min[0], worldBounds.max[0]);
    current.z = MathUtils.clamp(z, worldBounds.min[1], worldBounds.max[1]);
    if (x !== current.x || z !== current.z) this.speed *= Math.exp(-4 * dt);
    const underWheels = sampleRoad(current.x, current.z, current.y - 0.19);
    const supported = underWheels && underWheels.distance < underWheels.width / 2 + 0.66;
    if (supported) current.y = underWheels.elevation + 0.19;
    else current.y = MathUtils.damp(current.y, 0.19, 7, dt);
    this.body.rotation.y = this.heading;
    this.lean.rotation.z = MathUtils.damp(this.lean.rotation.z, -Math.atan(turnRate * this.speed / 22) * 0.68, 8, dt);
    this.front.rotation.y = this.steer * MathUtils.lerp(0.31, 0.05, Math.min(this.speed / 65, 1));
    const weightTransfer = MathUtils.clamp((this.speed - oldSpeed) / Math.max(dt, 0.008) / 25, -1.1, 1.1);
    const frontDive = Math.max(0, -weightTransfer) * 0.115;
    const squat = Math.max(0, weightTransfer);
    const wheelie = this.grip * MathUtils.clamp((squat - 0.55) * 1.7, 0, 1)
      * MathUtils.smoothstep(this.speed, 3, 11) * (1 - MathUtils.smoothstep(this.speed, 20, 34));
    this.frontLift = MathUtils.damp(this.frontLift, wheelie * 0.24, wheelie > 0 ? 6 : 12, dt);
    this.forkCompression = MathUtils.damp(this.forkCompression, frontDive, 14, dt);
    this.front.position.y = 0.33 + this.frontLift;
    this.fork.position.y = -this.forkCompression;
    this.chassis.position.y = MathUtils.damp(this.chassis.position.y, -squat * 0.085 - frontDive * 0.24 + wheelie * 0.08, 9, dt);
    this.chassis.rotation.x = MathUtils.damp(this.chassis.rotation.x, frontDive * 0.92 - squat * 0.035 - wheelie * 0.14, 8, dt);
    this.rider.rotation.z = MathUtils.damp(this.rider.rotation.z, this.lean.rotation.z * 0.29, 8, dt);
    this.rider.rotation.x = MathUtils.damp(this.rider.rotation.x, 0.11 * MathUtils.smoothstep(this.speed, 14, 70) + frontDive * 0.8, 7, dt);
    this.helmet.rotation.y = MathUtils.damp(this.helmet.rotation.y, this.steer * moving * 0.47, 7, dt);
    this.helmet.rotation.z = MathUtils.damp(this.helmet.rotation.z, -this.lean.rotation.z * 0.20, 7, dt);
    this.frontWheel.rotation.x += this.speed * (1 - lockup * 0.44) * dt / 0.33;
    this.rearWheel.rotation.x += this.speed * (1 + (throttle ? this.tireSlip * 0.18 : -lockup * 0.62)) * dt / 0.33;
    return supported ? underWheels : undefined;
  }
}
