import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, PCFSoftShadowMap,
  Object3D, Vector3, type Scene, type WebGLRenderer,
} from 'three';
import { updateWater } from './water';

export const qualitySettings = {
  low: { shadow: 512, cap: 0.9, floor: 0.55, density: 0.46, shadowInterval: 84 },
  medium: { shadow: 1024, cap: 1.25, floor: 0.65, density: 0.75, shadowInterval: 48 },
  high: { shadow: 2048, cap: 1.65, floor: 0.78, density: 1, shadowInterval: 32 },
};
export type GraphicsQuality = keyof typeof qualitySettings;

export const timeNames = ['Daylight', 'Golden Sunset', 'Hyderabad Night'] as const;
const phases = [
  { sky: 0xa5c2d7, haze: 0xacbfc9, ambient: 0xd5e8ff, earth: 0xb7a18a, sun: 0xffe7c4,
    key: 2.55, fill: 1.48, density: 0.00118, exposure: 1.04, angle: [-25, 49, -20], night: 0 },
  { sky: 0xe4a47f, haze: 0xd8a587, ambient: 0xf7cdad, earth: 0x847585, sun: 0xffab6d,
    key: 3.0, fill: 1.03, density: 0.00147, exposure: 1, angle: [-47, 21, -29], night: 0.08 },
  { sky: 0x192c4a, haze: 0x253954, ambient: 0x87a9dc, earth: 0x5f596e, sun: 0xa8c8ff,
    key: 0.68, fill: 0.7, density: 0.00168, exposure: 1.07, angle: [36, 49, -22], night: 1 },
] as const;

export class Environment {
  private phase = 0;
  private readonly sky = new Color(phases[0].sky);
  private readonly fog = new FogExp2(phases[0].haze, phases[0].density);
  private readonly ambient = new HemisphereLight(phases[0].ambient, phases[0].earth, phases[0].fill);
  private readonly light = new DirectionalLight(phases[0].sun, phases[0].key);
  private readonly direction = new Vector3(...phases[0].angle);
  private readonly sunGoal = new Vector3();
  private readonly anchor = new Vector3(Infinity, Infinity, Infinity);
  private readonly shadowShift = new Vector3();
  private readonly appliedDirection = new Vector3();
  private readonly tint = new Color();
  private shadowSize = 0;
  private shadowInterval = 48;
  private shadowTime = -Infinity;
  private frame = 0;
  night = 0;

  constructor(scene: Scene, private readonly renderer: WebGLRenderer) {
    scene.background = this.sky;
    scene.fog = this.fog;
    scene.add(this.ambient, this.light, this.light.target);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = phases[0].exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.light.castShadow = true;
    const { camera } = this.light.shadow;
    camera.left = camera.bottom = -32;
    camera.right = camera.top = 32;
    camera.near = 1;
    camera.far = 207;
    camera.updateProjectionMatrix();
    this.light.shadow.bias = -0.00035;
    this.light.shadow.normalBias = 0.035;
    this.light.shadow.radius = 1.7;
  }

  get name() { return timeNames[this.phase]; }

  cycle() { this.phase = (this.phase + 1) % phases.length; }

  quality(value: GraphicsQuality) {
    this.shadowInterval = qualitySettings[value].shadowInterval;
    const size = Math.min(qualitySettings[value].shadow, this.renderer.capabilities.maxTextureSize);
    if (size === this.shadowSize) return;
    const shadow = this.light.shadow;
    shadow.map?.dispose();
    shadow.map = null;
    shadow.mapSize.set(size, size);
    this.shadowSize = size;
    this.renderer.shadowMap.needsUpdate = true;
  }

  update(position: Vector3, time: number, dt: number, frameTime: number) {
    const phase = phases[this.phase];
    const mix = 1 - Math.exp(-2.6 * dt);
    this.sky.lerp(this.tint.setHex(phase.sky), mix);
    this.fog.color.lerp(this.tint.setHex(phase.haze), mix);
    this.fog.density = MathUtils.lerp(this.fog.density, phase.density, mix);
    this.ambient.color.lerp(this.tint.setHex(phase.ambient), mix);
    this.ambient.groundColor.lerp(this.tint.setHex(phase.earth), mix);
    this.ambient.intensity = MathUtils.lerp(this.ambient.intensity, phase.fill, mix);
    this.light.color.lerp(this.tint.setHex(phase.sun), mix);
    this.light.intensity = MathUtils.lerp(this.light.intensity, phase.key, mix);
    this.renderer.toneMappingExposure = MathUtils.lerp(this.renderer.toneMappingExposure, phase.exposure, mix);
    this.night = MathUtils.lerp(this.night, phase.night, mix);
    this.sunGoal.set(phase.angle[0], phase.angle[1], phase.angle[2]);
    this.direction.lerp(this.sunGoal, mix);
    const movement = this.anchor.distanceToSquared(position);
    const since = time - this.shadowTime;
    const cadence = frameTime > 45 ? 3 : frameTime > 28 ? 2 : 1;
    const movedLight = this.direction.distanceToSquared(this.appliedDirection) > 0.035;
    if (movement > 441 || (this.frame++ % cadence === 0 && since >= this.shadowInterval
      && (movement > 0.18 || movedLight || since > 550))) {
      // Quantize the moving frustum in light space to reduce edge shimmer.
      const texel = 64 / Math.max(this.shadowSize, 512);
      const right = this.shadowShift.crossVectors(Object3D.DEFAULT_UP, this.direction).normalize();
      const up = this.sunGoal.crossVectors(this.direction, right).normalize();
      const x = position.dot(right);
      const y = position.dot(up);
      this.anchor.copy(position).addScaledVector(right, Math.round(x / texel) * texel - x)
        .addScaledVector(up, Math.round(y / texel) * texel - y);
      this.light.target.position.copy(this.anchor);
      this.light.position.copy(this.anchor).addScaledVector(this.direction, 1.55);
      this.renderer.shadowMap.needsUpdate = true;
      this.appliedDirection.copy(this.direction);
      this.shadowTime = time;
    }
    updateWater(time / 1000, this.sky, this.direction, this.light.color, this.night);
  }
}
