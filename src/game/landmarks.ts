import { BoxGeometry, BufferGeometry, CylinderGeometry, ExtrudeGeometry, MeshStandardMaterial, Shape, SphereGeometry, Vector3 } from 'three';
import { project, tileIndex } from './geography.mjs';
import { type Chunk, type Point } from './chunk';
import { GeometryBatch, palette } from './geometry';
import { stationTrack } from './metro';

const limestone = new MeshStandardMaterial({ color: 0xe4d3aa });
const accent = new MeshStandardMaterial({ color: 0xb96743 });
const white = new MeshStandardMaterial({ color: 0xe2e8df });
const iron = new MeshStandardMaterial({ color: 0x426d70 });
const granite = new MeshStandardMaterial({ color: 0x917452 });
const rock = new MeshStandardMaterial({ color: 0x73694b, roughness: 1 });
const shadowedStone = new MeshStandardMaterial({ color: 0xa99776 });
const stationGlass = new MeshStandardMaterial({ color: 0x557d82, roughness: 0.45 });
const stationColors = {
  red: new MeshStandardMaterial({ color: 0xb14d47 }),
  blue: new MeshStandardMaterial({ color: 0x3b75a1 }),
  green: new MeshStandardMaterial({ color: 0x608a55 }),
};

const locations = {
  tolichowki: project(17.37444, 78.44167) as Point,
  charminar: project(17.36163, 78.47467) as Point,
  hitech: project(17.45012, 78.38076) as Point,
  tankBund: project(17.4201583, 78.4835278) as Point,
  buddha: project(17.41557, 78.47502) as Point,
  secunderabad: project(17.43315, 78.50148) as Point,
  cableBridge: project(17.43169, 78.38988) as Point,
  golconda: project(17.383309, 78.401053) as Point,
  shamshabad: project(17.25364, 78.37941) as Point,
  rtcCinema: [1128.1, -2448.3] as Point,
};

export const destinations: { name: string; point: Point; hint: string; arrivalPoint?: Point; facePin?: boolean }[] = [
  { name: 'Tolichowki', point: locations.tolichowki, hint: 'Old Bombay Highway' },
  {
    name: 'Charminar', point: locations.charminar, hint: 'Old City', facePin: true,
    arrivalPoint: [locations.charminar[0] - 10, locations.charminar[1] + 66],
  },
  { name: 'HITEC City', point: locations.hitech, hint: 'Cyber Towers' },
  { name: 'HITEC Metro', point: project(17.4490055, 78.3831376) as Point, hint: 'Blue Line station', facePin: true, arrivalPoint: [-10928.06, -7036.41] },
  { name: 'Ameerpet', point: project(17.43572, 78.44479) as Point, hint: 'Metro interchange', facePin: true, arrivalPoint: [-4409.23, -5552.9] },
  { name: 'S.R. Nagar', point: [-4589.6, -5829.7], hint: 'Mapped bus stop', facePin: true },
  { name: 'Tank Bund', point: locations.tankBund, hint: 'Hussain Sagar' },
  { name: 'Secunderabad', point: locations.secunderabad, hint: 'Railway station', facePin: true },
  { name: 'Shamshabad ORR', point: locations.shamshabad, hint: 'Southern interchange' },
  { name: 'RTC X Roads', point: locations.rtcCinema, hint: 'Sandhya 70mm', facePin: true,
    arrivalPoint: [locations.rtcCinema[0] + 6.25, locations.rtcCinema[1] - 40.7] },
];

export const sights = [
  { name: 'Golconda Fort', point: locations.golconda },
  { name: 'Durgam Cheruvu Cable Bridge', point: locations.cableBridge },
];

function model(batch: GeometryBatch, x: number, z: number, rotation = 0) {
  const add = (geometry: BufferGeometry, material: MeshStandardMaterial) =>
    batch.add(geometry.rotateY(rotation).translate(x, 0, z), material);
  return {
    box(w: number, h: number, d: number, px: number, y: number, pz: number, material = limestone) {
      add(new BoxGeometry(w, h, d).translate(px, y, pz), material);
    },
    column(top: number, bottom: number, h: number, px: number, y: number, pz: number, material = limestone) {
      add(new CylinderGeometry(top, bottom, h, 8).translate(px, y, pz), material);
    },
    dome(r: number, h: number, px: number, y: number, pz: number, material = limestone) {
      add(new SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, h / r, 1).translate(px, y, pz), material);
    },
    arch(span: number, opening: number, height: number, spring: number, depth: number,
      px: number, y: number, pz: number, angle = 0, material = limestone) {
      const shape = new Shape().moveTo(-span / 2, 0).lineTo(-opening / 2, 0).lineTo(-opening / 2, spring);
      for (let i = 1; i <= 10; i++) {
        const turn = Math.PI * (1 - i / 10);
        shape.lineTo(Math.cos(turn) * opening / 2, spring + Math.sin(turn) * opening / 2);
      }
      shape.lineTo(opening / 2, 0).lineTo(span / 2, 0).lineTo(span / 2, height).lineTo(-span / 2, height).closePath();
      add(new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2)
        .rotateY(angle).translate(px, y, pz), material);
    },
    cable(start: Vector3, end: Vector3) {
      const vector = end.clone().sub(start);
      const geometry = new CylinderGeometry(0.16, 0.16, vector.length(), 5)
        .rotateZ(Math.atan2(-vector.x, vector.y))
        .translate((start.x + end.x) / 2, (start.y + end.y) / 2, start.z);
      add(geometry, white);
    },
  };
}

type Model = ReturnType<typeof model>;

const landmarks: { point: Point; angle?: number; draw: (piece: Model) => void }[] = [
  {
    point: locations.charminar,
    draw(m) {
      m.box(23, 1.1, 23, 0, 0.55, 0, shadowedStone);
      m.box(19, 5.1, 19, 0, 15, 0);
      m.box(21, 0.65, 21, 0, 12.55, 0, shadowedStone);
      m.box(21.8, 0.8, 21.8, 0, 18, 0);
      for (const side of [-1, 1]) {
        m.arch(17, 9.8, 11.7, 4.7, 2.4, 0, 1, side * 8.35);
        m.arch(17, 9.8, 11.7, 4.7, 2.4, side * 8.35, 1, 0, Math.PI / 2);
        for (const offset of [-5, 0, 5]) {
          m.box(2.15, 3.15, 0.13, offset, 15.25, side * 9.57, shadowedStone);
          m.box(0.13, 3.15, 2.15, side * 9.57, 15.25, offset, shadowedStone);
        }
      }
      for (const side of [-1, 1]) for (const offset of [-6, -3, 0, 3, 6]) {
        m.box(1, 0.8, 0.75, offset, 18.65, side * 10.15);
        m.box(0.75, 0.8, 1, side * 10.15, 18.65, offset);
      }
      for (const x of [-8.3, 8.3]) {
        for (const z of [-8.3, 8.3]) {
          m.column(2.1, 2.8, 30, x, 16, z);
          for (const level of [14, 22, 28]) m.column(3, 3, 1, x, level, z);
          m.dome(2.6, 4.5, x, 31, z);
          m.column(0.14, 0.4, 2, x, 36, z, accent);
        }
      }
    },
  },
  {
    point: locations.golconda,
    angle: 0.16,
    draw(m) {
      m.column(25, 44, 10, -18, 5, -23, rock);
      m.column(16, 26, 8, -18, 13, -23, granite);
      m.arch(16, 6.2, 10.5, 3.2, 5, 0, 0, 0, 0, granite);
      m.box(16.8, 0.6, 6.1, 0, 10.6, 0, shadowedStone);
      for (const side of [-1, 1]) {
        m.box(22, 7, 5.8, side * 19, 3.5, 0, granite);
        m.column(6.2, 7.5, 9.5, side * 31, 4.75, 0, granite);
        m.column(6.6, 6.2, 0.7, side * 31, 9.8, 0, shadowedStone);
        for (const z of [-5, 0, 5]) m.box(1.7, 1.3, 1.6, side * 31 + z, 10.6, 4.6, granite);
      }
      for (let x = -27; x <= 27; x += 3.6) m.box(1.65, 1.15, 1.35, x, Math.abs(x) < 8.5 ? 11.25 : 7.55, 2.34, granite);
      m.arch(22, 7, 7.7, 2.4, 3, -21, 16.8, -20, 0, shadowedStone);
      m.box(24, 0.65, 12, -21, 24.6, -24, granite);
      for (const x of [-29, -21, -13]) m.dome(2.45, 2, x, 24.95, -25, shadowedStone);
    },
  },
  {
    point: locations.tankBund,
    angle: -0.69,
    draw(m) {
      m.box(4.6, 0.34, 109, -16.7, 0.16, 0, limestone);
      m.box(0.36, 0.35, 109, -18.7, 0.51, 0, granite);
      m.box(0.24, 0.23, 109, -18.7, 1.48, 0, limestone);
      for (let z = -52; z <= 52; z += 4) {
        m.column(0.17, 0.23, 0.92, -18.7, 0.96, z);
      }
      for (const z of [-42, 0, 42]) {
        m.box(1.25, 0.6, 1.25, -17.2, 0.64, z, shadowedStone);
        m.column(0.085, 0.18, 3.3, -17.2, 2.3, z, iron);
        m.dome(0.32, 0.42, -17.2, 4.1, z, white);
      }
    },
  },
  {
    point: locations.buddha,
    draw(m) {
      m.column(12, 14, 1.8, 0, 0.9, 0, palette.concrete);
      m.box(7, 2.8, 6, 0, 3.1, 0, white);
      m.column(2.6, 2, 10, 0, 9.2, 0, white);
      m.column(1.5, 2.8, 3.2, 0, 15.8, 0, white);
      m.column(1.28, 1.44, 2.6, 0, 18.2, 0, white);
      m.dome(1.28, 1.6, 0, 19.5, 0, white);
    },
  },
  {
    point: locations.cableBridge,
    angle: 0.31,
    draw(m) {
      for (const x of [-50, 50]) {
        for (const z of [-13, 13]) {
          m.box(2.8, 23, 2.4, x, 13, z, white);
          for (const distance of [-34, -24, -14, 14, 24, 34]) {
            m.cable(new Vector3(x, 24, z), new Vector3(x + distance, 8, z));
          }
        }
        m.box(2.8, 1.6, 28, x, 24, 0, white);
      }
      for (const side of [-1, 1]) {
        m.box(158, 0.55, 0.34, 0, 8.5, side * 15, white);
        m.box(158, 0.72, 0.3, 0, 7.75, side * 14.92, palette.concrete);
      }
    },
  },
  {
    point: locations.tolichowki,
    draw(m) {
      m.box(9, 0.5, 4, 0, 0.25, 0, palette.concrete);
      for (const x of [-4, 4]) m.box(0.6, 4.2, 0.6, x, 2.3, 0, iron);
      m.box(9.2, 1.8, 0.45, 0, 4.2, 0, accent);
    },
  },
  {
    point: locations.secunderabad,
    angle: 0.16,
    draw(m) {
      for (const x of [-27, 27]) {
        m.box(29, 8, 13, x, 4, 0, limestone);
        m.box(30, 1, 14, x, 8.3, 0, accent);
        for (const offset of [-9, -3, 3, 9]) m.box(2.2, 3.4, 0.3, x + offset, 4.7, -6.6, iron);
      }
      m.box(27, 10, 17, 0, 5, 0);
      m.box(12, 7, 12, 0, 13.1, 0);
      m.box(13.5, 1.4, 13.5, 0, 16.5, 0, accent);
      m.dome(5.1, 4.9, 0, 17, 0, accent);
      m.box(3.3, 3.3, 0.3, 0, 13.4, -6.1, iron);
    },
  },
];

export function addLandmarks(batch: GeometryBatch, chunk: Chunk, size: number) {
  const { x, z } = chunk;
  for (const { point, angle, draw } of landmarks) {
    if (tileIndex(point[0]) === x && tileIndex(point[1]) === z) {
      draw(model(batch, point[0] - x * size, point[1] - z * size, angle));
    }
  }
  for (const { point, line } of chunk.stations ?? []) {
    const [localX, localZ] = point;
    const track = stationTrack(chunk, localX, localZ);
    if (!track) continue;
    const m = model(batch, localX, localZ, track.angle);
    const height = track.elevation;
    m.box(94, 1.25, 16, 0, height - 0.8, 0, palette.concrete);
    m.box(83, 0.7, 17.7, 0, height + 5.1, 0, white);
    for (const side of [-1, 1]) {
      m.box(85, 0.8, 0.8, 0, height + 4.66, side * 8.5, stationColors[line]);
      m.box(87, 0.45, 1.1, 0, height + 0.4, side * 7.7, palette.concrete);
      for (let i = -36; i <= 36; i += 9) {
        m.box(0.45, 4.25, 0.53, i, height + 2.6, side * 7.8, white);
        if (i < 36) m.box(7.7, 1.18, 0.2, i + 4.5, height + 2.8, side * 7.8, stationGlass);
      }
      for (let step = 0; step < 24; step++) {
        const y = height * (step + 1) / 24;
        m.box(0.62, y, 2.7, side * (47 - step * 0.6), y / 2, side * 10.2, palette.concrete);
      }
      m.box(16, 0.24, 3.5, side * 40, height + 1.8, side * 10.2, stationGlass);
      for (let post = 0; post < 4; post++) m.box(0.18, height + 1.8, 0.18, side * (34 + post * 4), (height + 1.8) / 2, side * 12, iron);
    }
  }
}
