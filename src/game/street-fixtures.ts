import {
  AdditiveBlending, BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, DodecahedronGeometry,
  Float32BufferAttribute, Group, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  Color, PlaneGeometry, SRGBColorSpace, type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Chunk } from './chunk';
import type { StreetlightPlacement } from './medians';
import { sidewalkWidth } from './road-classes.mjs';
import { areaContains, footprintBounds, Streetscape, variation } from './streetscape';

const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });
const transform = new Object3D();
let canopy: BufferGeometry | undefined;
let palms: BufferGeometry | undefined;
let flowering: BufferGeometry | undefined;
let lamp: BufferGeometry | undefined;
let warmPool: MeshBasicMaterial | undefined;
const poolPlane = new PlaneGeometry(13, 13).rotateX(-Math.PI / 2).translate(2.25, 0.292, 0);
const bulb = new BoxGeometry(0.35, 0.05, 0.22).translate(1.06, 6.055, 0);
const bulbMaterial = new MeshStandardMaterial({ color: 0xf3dbac, emissive: 0xffaa51, emissiveIntensity: 0.05 });

function poolMaterial() {
  if (warmPool) return warmPool;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const falloff = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
  falloff.addColorStop(0, '#fff0bc');
  falloff.addColorStop(0.3, '#ffca7479');
  falloff.addColorStop(0.66, '#ffa2592c');
  falloff.addColorStop(1, '#ff8f4200');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, 64, 64);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return warmPool = new MeshBasicMaterial({ map, color: 0xffcb94, blending: AdditiveBlending,
    transparent: true, depthWrite: false, opacity: 0, toneMapped: false });
}

export function updateStreetLighting(night: number) {
  if (warmPool) {
    warmPool.visible = night > 0.025;
    warmPool.opacity = night * 0.78;
  }
  bulbMaterial.emissiveIntensity = 0.05 + night * 3.2;
}

function combine(parts: [BufferGeometry, number][]) {
  const batch = parts.map(([base, tint]) => {
    const geometry = base.index ? base.toNonIndexed() : base;
    if (geometry !== base) base.dispose();
    geometry.deleteAttribute('uv');
    const color = new Color(tint);
    const rgb = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let i = 0; i < rgb.length; i += 3) rgb.set([color.r, color.g, color.b], i);
    geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
    return geometry;
  });
  const combined = mergeGeometries(batch)!;
  batch.forEach(part => part.dispose());
  return combined;
}

function treeMesh() {
  return canopy ??= combine([
    [new CylinderGeometry(0.13, 0.3, 3.2, 6).translate(0, 1.6, 0), 0x65513c],
    [new CylinderGeometry(0.075, 0.125, 1.65, 5).rotateZ(0.53).translate(-0.38, 2.65, 0), 0x6b5946],
    [new CylinderGeometry(0.08, 0.12, 1.72, 5).rotateZ(-0.69).translate(0.52, 2.7, 0.1), 0x6b5946],
    [new DodecahedronGeometry(1.8).scale(1.16, 0.68, 1.02).translate(0, 4.26, 0), 0x526e3d],
    [new DodecahedronGeometry(1.48).scale(1.1, 0.72, 0.96).translate(-1.33, 3.62, 0.56), 0x466039],
    [new DodecahedronGeometry(1.58).scale(1.07, 0.68, 0.92).translate(1.43, 3.89, 0.33), 0x647e45],
    [new DodecahedronGeometry(1.3).scale(1.09, 0.78, 0.96).translate(0.7, 3.7, -1.22), 0x58713d],
  ]);
}

function palmMesh() {
  if (palms) return palms;
  const parts: [BufferGeometry, number][] = [
    [new CylinderGeometry(0.11, 0.23, 5.75, 6).rotateZ(0.06).translate(0, 2.85, 0), 0x867356],
    [new DodecahedronGeometry(0.37).translate(-0.17, 5.62, 0), 0x566537],
  ];
  for (let i = 0; i < 7; i++) {
    const angle = i * Math.PI * 2 / 7;
    parts.push([
      new BoxGeometry(1.48, 0.11, 0.39).rotateZ(0.19).translate(0.68, 5.75, 0).rotateY(angle).translate(-0.17, 0, 0),
      i % 2 ? 0x638046 : 0x486b3e,
    ], [
      new BoxGeometry(0.87, 0.08, 0.26).rotateZ(-0.53).translate(1.61, 5.68, 0).rotateY(angle).translate(-0.17, 0, 0),
      i % 2 ? 0x587640 : 0x426336,
    ]);
  }
  return palms = combine(parts);
}

function lampMesh() {
  return lamp ??= combine([
    [new CylinderGeometry(0.075, 0.13, 6.2, 5).translate(0, 3.1, 0), 0x525b54],
    [new BoxGeometry(1.18, 0.11, 0.13).translate(0.52, 6.19, 0), 0x525b54],
    [new BoxGeometry(0.46, 0.13, 0.31).translate(1.04, 6.12, 0), 0xe2d7be],
  ]);
}

type Placement = [x: number, z: number, angle: number, scale: number];

function instances(group: Group, geometry: BufferGeometry, placements: Placement[], shader: Material = material) {
  const mesh = new InstancedMesh(geometry, shader, placements.length);
  for (const [i, [x, z, angle, scale]] of placements.entries()) {
    transform.position.set(x, 0, z);
    transform.rotation.y = angle;
    transform.scale.setScalar(scale);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = shader === material;
  mesh.receiveShadow = shader === material;
  group.add(mesh);
  return mesh;
}

export function addStreetFixtures(chunk: Chunk, group: Group, streets: Streetscape, density: number,
  medianLights: StreetlightPlacement[]) {
  const trees: Placement[] = [];
  const palmTrees: Placement[] = [];
  const floweringTrees: Placement[] = [];
  const lamps: Placement[] = [...medianLights];
  const lampSites = new Set(lamps.map(([x, z]) => `${Math.floor(x / 8)}_${Math.floor(z / 8)}`));
  const occupied = new Set<string>();
  const seedAt = (x: number, z: number) => variation(Math.round(x * 7) + chunk.x * 7000, Math.round(z * 7) + chunk.z * 7000);

  function plant(x: number, z: number, allowPalm = false) {
    if (trees.length + palmTrees.length + floweringTrees.length >= 185 || !streets.clearGround(x, z, 1.1)) return;
    const key = `${Math.floor(x / 7)}_${Math.floor(z / 7)}`;
    if (occupied.has(key) || lampSites.has(`${Math.floor(x / 8)}_${Math.floor(z / 8)}`)) return;
    occupied.add(key);
    const seed = seedAt(x, z);
    const usePalm = allowPalm && seed % 5 < 2 && palmTrees.length < 48;
    const scale = 0.73 + (seed % 29) / 52;
    (usePalm ? palmTrees : seed % 4 === 0 ? floweringTrees : trees).push([x, z, (seed % 360) * Math.PI / 180, scale]);
  }

  for (const water of chunk.water) {
    if (!('rings' in water) || !water.rings[0] || water.rings[0].length < 10) continue;
    const points = water.rings[0];
    let next = 10;
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1];
      const dx = points[i][0] - x;
      const dz = points[i][1] - z;
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      for (; next < length; next += 28) {
        const seed = seedAt(x + next, z + next);
        const offset = 3.2 + seed % 7;
        for (const side of [-1, 1]) {
          const px = x + (dx * next + dz * offset * side) / length;
          const pz = z + (dz * next - dx * offset * side) / length;
          if (areaContains(water, px, pz)) continue;
          plant(px, pz, true);
          if (seed % 4 === 0) plant(px + dx / length * 8, pz + dz / length * 8, true);
        }
      }
      next -= length;
    }
  }
  for (const park of chunk.parks) {
    const { minX, minZ, maxX, maxZ } = footprintBounds(park.rings[0]);
    let planted = 0;
    for (let x = Math.floor(minX / 19) * 19; x < maxX && planted < 64; x += 19) {
      for (let z = Math.floor(minZ / 19) * 19; z < maxZ && planted < 64; z += 19) {
        const seed = seedAt(x, z);
        if (seed % 7 <= 1) continue;
        const px = Math.max(minX + 1, x + 2 + seed % 15);
        const pz = Math.max(minZ + 1, z + 2 + (seed >>> 8) % 15);
        if (!areaContains(park, px, pz)) continue;
        plant(px, pz, seed % 9 === 0);
        planted++;
      }
    }
  }
  for (const road of chunk.roads) {
    if (!/^(motorway|primary|secondary|tertiary|trunk|residential|unclassified|living_street)$/.test(road.class) || road.elevation) continue;
    const local = /^(residential|unclassified|living_street)$/.test(road.class);
    const { width, innerSide } = streets.carriageway(road);
    const pavement = sidewalkWidth(road);
    let next = local ? 15 : 12;
    let count = 0;
    for (let i = 1; i < road.points.length; i++) {
      const [x, z] = road.points[i - 1];
      const dx = road.points[i][0] - x;
      const dz = road.points[i][1] - z;
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      for (; next < length; next += local ? 46 : 29) {
        const preferred = ++count % 2 ? 1 : -1;
        for (const side of innerSide ? [-innerSide] : [preferred, -preferred]) {
          const offset = side * (width / 2 + Math.max(0.95, pavement * 0.72));
          const px = x + (dx * next + dz * offset) / length;
          const pz = z + (dz * next - dx * offset) / length;
          const key = `${Math.floor(px / 8)}_${Math.floor(pz / 8)}`;
          if (lampSites.has(key) || occupied.has(`${Math.floor(px / 7)}_${Math.floor(pz / 7)}`)
            || !streets.clearGround(px, pz, 0.7) || streets.roadAt(px, pz, 1.7, road)) continue;
          lampSites.add(key);
          lamps.push([px, pz, Math.atan2(-dx * side, -dz * side), 1]);
          break;
        }
        if (road.class === 'motorway' || next + 9 >= length) continue;
        const offset = (innerSide ? -innerSide : -preferred) * (width / 2 + pavement + 1.65);
        const px = x + (dx * (next + 9) + dz * offset) / length;
        const pz = z + (dz * (next + 9) - dx * offset) / length;
        const seed = seedAt(px, pz);
        if (!local || seed % 3 === 0) plant(px, pz, !local && seed % 8 === 0);
      }
      next -= length;
    }
  }
  const parts: { mesh: InstancedMesh; capacity: number }[] = [];
  function place(geometry: BufferGeometry, layout: Placement[], shader?: Material) {
    parts.push({ mesh: instances(group, geometry, layout, shader), capacity: layout.length });
  }
  const sort = (a: Placement, b: Placement) => seedAt(a[0], a[1]) - seedAt(b[0], b[1]);
  if (trees.length) place(treeMesh(), trees.sort(sort));
  if (floweringTrees.length) {
    flowering ??= combine([
      [new CylinderGeometry(0.13, 0.3, 3.5, 6).translate(0, 1.75, 0), 0x685642],
      [new DodecahedronGeometry(2.4).scale(1.5, 0.42, 1.2).translate(0, 4, 0), 0x597346],
      [new DodecahedronGeometry(1.2).scale(1.3, 0.28, 1).translate(-1.6, 4.3, 0.3), 0xb66b3c],
      [new DodecahedronGeometry(1).scale(1.5, 0.3, 1).translate(1.8, 4.25, -0.3), 0xc47d42],
    ]);
    place(flowering, floweringTrees.sort(sort));
  }
  if (palmTrees.length) place(palmMesh(), palmTrees.sort(sort));
  if (lamps.length) {
    instances(group, lampMesh(), lamps);
    instances(group, bulb, lamps, bulbMaterial);
    instances(group, poolPlane, lamps, poolMaterial());
  }
  const resize = (fraction: number) => {
    for (const { mesh, capacity } of parts) {
      mesh.count = Math.max(1, Math.round(capacity * fraction));
    }
  };
  resize(density);
  return resize;
}
