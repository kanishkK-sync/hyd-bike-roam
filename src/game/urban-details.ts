import { renderedRoofHeights } from './buildings';
import { BoxGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Group, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import type { Chunk } from './chunk';
import { GeometryBatch } from './geometry';
import { stationTrack } from './metro';
import { Streetscape, variation } from './streetscape';

const steel = new MeshStandardMaterial({ color: 0x596266, metalness: 0.65, roughness: 0.48 });
const glass = new MeshStandardMaterial({ color: 0x557f86, metalness: 0.3, roughness: 0.25, transparent: true, opacity: 0.58, depthWrite: false });
const dark = new MeshStandardMaterial({ color: 0x303333, roughness: 0.96 });
const yellow = new MeshStandardMaterial({ color: 0xddb946 });
const white = new MeshStandardMaterial({ color: 0xd9d5bf });
const lineColors = { red: '#c7393e', blue: '#1768b4', green: '#198452' };
const canvasPool: HTMLCanvasElement[] = [];
const glowing = new Set<MeshStandardMaterial>();
let artwork: MeshStandardMaterial | undefined;

export function updateUrbanLighting(night: number) {
  for (const material of glowing) material.emissiveIntensity = 0.12 + night * 1.05;
}

function atlas(canvas: HTMLCanvasElement) {
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const material = new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffddae,
    emissiveIntensity: 0.12, roughness: 0.55, side: DoubleSide });
  glowing.add(material);
  return material;
}

function ads() {
  if (artwork) return artwork;
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const cards = [
    ['వెండితెర', 'CINEMA • NOW SHOWING', '#581b36'], ['HYDERABAD', 'BUILD THE NEXT IDEA', '#0a345c'],
    ['ఇరానీ చాయ్', 'CHAI • BUN • BIRYANI', '#7b3924'], ['ముత్యాల నగరం', 'PEARLS OF HYDERABAD', '#264d42'],
    ['మన హైదరాబాద్', 'KEEP OUR CITY CLEAN', '#155d4b'], ['CITY LIGHTS', 'DISCOVER HYDERABAD', '#382b68'],
    ['హైదరాబాద్', 'WEEKEND ON THE BIG SCREEN', '#8a251c'], ['HITEC CITY', 'CREATE • CONNECT • GROW', '#153d58'],
  ];
  cards.forEach(([title, subtitle, background], i) => {
    const x = i % 2 * 512, y = Math.floor(i / 2) * 128;
    ctx.fillStyle = background; ctx.fillRect(x, y, 512, 128);
    ctx.fillStyle = '#f1bc59';
    ctx.beginPath(); ctx.arc(x + 437, y + 62, 44, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = background;
    for (let j = 0; j < 5; j++) ctx.fillRect(x + 405 + j * 14, y + 44 - j % 3 * 8, 8, 45 + j % 3 * 8);
    ctx.strokeStyle = '#f1bc59'; ctx.lineWidth = 2; ctx.strokeRect(x + 5, y + 5, 502, 118);
    ctx.fillStyle = '#fff2d7'; ctx.font = 'bold 33px "Nirmala UI", sans-serif'; ctx.fillText(title, x + 22, y + 57, 365);
    ctx.font = 'bold 15px sans-serif'; ctx.fillText(subtitle, x + 24, y + 91, 365);
  });
  return artwork = atlas(canvas);
}

// Each tile uses one recyclable label canvas. Shared artwork is retained across tile loads.
export function addUrbanDetails(chunk: Chunk, streets: Streetscape, parent: Group, density: number) {
  const labels = canvasPool.pop() ?? document.createElement('canvas');
  labels.width = 1024; labels.height = 2048;
  const ctx = labels.getContext('2d')!;
  const labelMaterial = atlas(labels);
  let labelCount = 0;
  const essential = new GeometryBatch();
  const extra = new GeometryBatch();
  const detailGroup = new Group();
  const detailBatch = new GeometryBatch();
  const extraGroup = new Group();
  parent.add(extraGroup, detailGroup);

  function label(name: string, local: string, color = '#185d78') {
    if (labelCount >= 64) return undefined;
    const index = labelCount++;
    const x = index % 2 * 512, y = Math.floor(index / 2) * 64;
    ctx.fillStyle = color; ctx.fillRect(x, y, 512, 64);
    ctx.fillStyle = '#fff8dc'; ctx.font = 'bold 25px "Nirmala UI", sans-serif'; ctx.fillText(name, x + 12, y + 28, 488);
    ctx.font = '19px "Nirmala UI", sans-serif'; ctx.fillText(local, x + 12, y + 53, 488);
    return index;
  }
  function panel(batch: GeometryBatch, material: MeshStandardMaterial, index: number | undefined,
    x: number, y: number, z: number, width: number, height: number, angle: number, rows = 32) {
    if (index === undefined) return;
    const geometry = new PlaneGeometry(width, height).rotateY(angle).translate(x, y, z);
    const uv = geometry.getAttribute('uv');
    for (let v = 0; v < uv.count; v++) uv.setXY(v, (index % 2 + 0.008 + uv.getX(v) * 0.984) / 2,
      1 - (Math.floor(index / 2) + 0.992 - uv.getY(v) * 0.984) / rows);
    batch.add(geometry, material, `${Math.floor(x / 500)}:${Math.floor(z / 500)}`);
  }
  function box(batch: GeometryBatch, x: number, y: number, z: number, w: number, h: number, d: number,
    material = steel, angle = 0) {
    batch.add(new BoxGeometry(w, h, d).rotateY(angle).translate(x, y, z), material,
      `${Math.floor(x / 500)}:${Math.floor(z / 500)}`);
  }
  function hoarding(x: number, z: number, y: number, angle: number, art: number, rooftop = false) {
    const width = rooftop ? 9 : 7;
    box(extra, x, y + 1.7, z, width + 0.3, 3.7, 0.35, steel, angle);
    for (const side of [-1, 1]) panel(extra, ads(), art, x + Math.sin(angle) * side * 0.19,
      y + 1.7, z + Math.cos(angle) * side * 0.19, width, 3.4, angle + (side < 0 ? Math.PI : 0), 4);
    if (!rooftop) box(extra, x, y / 2, z, 0.65, y, 0.65);
    else for (const side of [-1, 1]) box(extra, x + Math.cos(angle) * side * 3, y - 0.8,
      z - Math.sin(angle) * side * 3, 0.2, 2, 0.2);
  }

  for (const station of chunk.stations ?? []) {
    const [x, z] = station.point;
    const track = stationTrack(chunk, x, z);
    if (!track) continue;
    const name = station.en || station.name;
    const index = label(name, station.te || 'హైదరాబాద్ మెట్రో', lineColors[station.line]);
    for (const side of [-1, 1]) {
      const angle = track.angle;
      panel(essential, labelMaterial, index, x + Math.cos(angle) * side * 46.6, track.elevation + 2.6,
        z - Math.sin(angle) * side * 46.6, 13, 2.1, angle + side * Math.PI / 2);
      panel(essential, labelMaterial, index, x + Math.sin(angle) * side * 8.7, track.elevation + 3.7,
        z + Math.cos(angle) * side * 8.7, 17, 2.2, angle + (side < 0 ? Math.PI : 0));
      const hub = station.lines.length > 1 ? station.lines.map(line => line.toUpperCase()).join(' / ') + ' INTERCHANGE' : station.line.toUpperCase() + ' LINE';
      panel(essential, labelMaterial, label(hub, 'ప్రవేశం • ENTRY', lineColors[station.line]),
        x + Math.cos(angle) * side * 47 + Math.sin(angle) * side * 10.2, 2.8,
        z - Math.sin(angle) * side * 47 + Math.cos(angle) * side * 10.2, 4, 0.8, angle);
    }
  }
  for (const stop of chunk.busStops ?? []) {
    const [sx, sz] = stop.point;
    const road = streets.roadAt(sx, sz, 30);
    if (!road) continue;
    const angle = road.heading, acrossX = Math.cos(angle), acrossZ = -Math.sin(angle);
    const side = (sx - road.x) * acrossX + (sz - road.z) * acrossZ < 0 ? -1 : 1;
    const offset = streets.carriageway(road.road).width / 2 + 2.2;
    const x = road.x + acrossX * side * offset, z = road.z + acrossZ * side * offset;
    if (!streets.clearGround(x, z, 0.5)) continue;
    // Long axis follows the pavement, leaving the road surface clear.
    const facing = angle + Math.PI / 2;
    box(essential, x, 2.8, z, 5.4, 0.22, 2.1, steel, facing);
    box(essential, x, 1.5, z, 4.9, 2.2, 0.12, glass, facing);
    box(essential, x, 0.55, z, 3.8, 0.15, 0.65, steel, facing);
    for (const end of [-1, 1]) box(essential, x + Math.sin(angle) * end * 2.3, 1.4,
      z + Math.cos(angle) * end * 2.3, 0.12, 2.8, 0.12);
    panel(essential, labelMaterial, label(stop.en || stop.name || 'BUS STOP', stop.te || 'బస్ స్టాప్'),
      x - acrossX * side * 0.15, 2.35, z - acrossZ * side * 0.15, 4.8, 0.5, facing + (side > 0 ? Math.PI : 0));
  }

  let pier = 0;
  for (const rail of chunk.metro) {
    if (rail.class === 'rail') continue;
    let next = 0;
    for (let i = 1; i < rail.points.length; i++) {
      const [ax, az] = rail.points[i - 1], [bx, bz] = rail.points[i];
      const length = Math.hypot(bx - ax, bz - az);
      for (; next < length; next += 32) {
        const x = ax + (bx - ax) * next / length, z = az + (bz - az) * next / length;
        const number = `${rail.line?.[0].toUpperCase() ?? 'M'} ${chunk.x + 30}-${chunk.z + 30}-${++pier}`;
        const index = label(number, 'HYDERABAD METRO', lineColors[rail.line ?? 'blue']);
        panel(essential, labelMaterial, index, x, 3.8, z + 1.015, 1.8, 0.65, 0);
        if (pier % 5 === 0) panel(extra, ads(), 4, x, 2.25, z - 1.02, 1.7, 2, Math.PI, 4);
      }
      next -= length;
    }
  }

  let furniture = 0;
  for (const road of chunk.roads) {
    if (!/^(primary|secondary|trunk|tertiary)$/.test(road.class)) continue;
    const width = streets.carriageway(road).width;
    for (let i = 1; i < road.points.length && furniture < 70; i++) {
      const [ax, az] = road.points[i - 1], [bx, bz] = road.points[i];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 16) continue;
      const dx = (bx - ax) / length, dz = (bz - az) / length, angle = Math.atan2(dx, dz);
      for (let t = 5; t < length - 5; t += 2.5) {
        if (road.elevation || streets.roadAt(ax + dx*t, az + dz*t, 2, road)) continue;
        for (const side of [-1, 1]) box(detailBatch, ax + dx*t + dz*side*(width/2+0.09), 0.265,
          az + dz*t - dx*side*(width/2+0.09), 0.25, 0.12, 1.25, Math.floor(t/2.5)%2 ? white : dark, angle);
      }
      const x = (ax+bx)/2, z = (az+bz)/2, seed = variation(Math.round(x)+chunk.x*1000, Math.round(z)+chunk.z*1000);
      const px = x + dz*(width/2+3.1), pz = z - dx*(width/2+3.1);
      if (!road.elevation) {
        box(detailBatch, x, 0.205, z, 1.8, 0.012, 2.5, dark, angle);
        detailBatch.add(new CylinderGeometry(0.36,0.36,0.015,12).translate(x+dz*1.3,0.215,z-dx*1.3), steel);
      }
      if (!streets.clearGround(px,pz,0.7)) continue;
      furniture++;
      box(detailBatch, px, 0.65, pz, 0.65, 1.3, 0.45, steel, angle);
      box(detailBatch, px+dz, 4, pz-dx, 0.17, 8, 0.17);
      box(detailBatch, px+dz, 7.7, pz-dx, 1.5, 0.12, 0.12, steel, angle);
      if (seed % 7 === 0) hoarding(px,pz,7.6,angle,chunk.x < -7 ? 7 : seed % 5);
      if (seed % 11 === 0 && !road.elevation && chunk.places?.some(p => p.kind === 'food' && Math.hypot(p.point[0]-px,p.point[1]-pz)<90)) {
        box(extra, px+dz*2,1,pz-dx*2,2.6,2,1.7,yellow,angle);
        box(extra, px+dz*2,2.15,pz-dx*2,3,0.18,2,steel,angle);
        panel(extra,ads(),2,px+dz*2,1.6,pz-dx*2+1.02,2.4,0.7,0,4);
      }
    }
  }
  let rooftops = 0;
  for (const place of chunk.places ?? []) {
    if (rooftops >= 5 || !['cinema','mall'].includes(place.kind)) continue;
    const [x,z]=place.point;
    const road=streets.roadAt(x,z,70);
    if (!road) continue;
    const nearby=chunk.buildings.find(b=>b.name===place.name);
    if (nearby) { hoarding(x,z,(renderedRoofHeights.get(nearby) ?? nearby.height ?? 8)+2,road.heading,place.kind==='cinema'?0:3,true); rooftops++; }
    else {
      const offset=streets.carriageway(road.road).width/2+4;
      const px=road.x+Math.cos(road.heading)*offset, pz=road.z-Math.sin(road.heading)*offset;
      if(streets.clearGround(px,pz,1)) { hoarding(px,pz,6,road.heading,place.kind==='cinema'?6:3); rooftops++; }
    }
  }
  labelMaterial.map!.needsUpdate = true;
  essential.finish(parent); extra.finish(extraGroup); detailBatch.finish(detailGroup);
  const setDensity = (value: number) => { extraGroup.visible = value >= 0.5; detailGroup.visible = value >= 0.65; };
  setDensity(density);
  return { setDensity, dispose() {
    glowing.delete(labelMaterial); labelMaterial.map?.dispose(); labelMaterial.dispose();
    if (canvasPool.length < 9) canvasPool.push(labels);
  } };
}
