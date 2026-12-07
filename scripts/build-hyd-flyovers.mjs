import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { chunkSize } from '../src/game/geography.mjs';
import { drivableClass } from '../src/game/road-classes.mjs';

const directory = new URL('../public/chunks/', import.meta.url);
const target = new URL('flyovers.json', directory);
const manifestUrl = new URL('manifest.json', directory);
const revision = 2;
const centimetres = (x, z) => `${Math.round(x * 100)}:${Math.round(z * 100)}`;
const round = value => Math.round(value * 100) / 100;

async function build() {
  const source = await readFile(manifestUrl, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!source) return;
  const manifest = JSON.parse(source);
  const signature = `${revision}:${createHash('sha256').update(source).digest('hex')}`;
  if (!process.argv.includes('--force')) {
    const existing = await readFile(target, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing && JSON.parse(existing).signature === signature) {
      console.log('Hyderabad flyover profiles are up to date.');
      return;
    }
  }
  const nodes = new Map();
  const decks = [];
  const readTile = async key => JSON.parse(await readFile(new URL(`${key}.json`, directory), 'utf8'));
  for (const key of manifest.tiles) {
    const { x, z, roads } = await readTile(key);
    roads.forEach((road, index) => {
      if (!(road.elevation > 0) || !drivableClass.test(road.class)) return;
      const ids = road.points.map(([a, b]) => {
        const id = centimetres(a + x * chunkSize, b + z * chunkSize);
        if (!nodes.has(id)) nodes.set(id, { edges: new Map(), distance: Infinity });
        return nodes.get(id);
      });
      for (let i = 1; i < ids.length; i++) {
        const length = Math.hypot(road.points[i][0] - road.points[i - 1][0], road.points[i][1] - road.points[i - 1][1]);
        if (length > 0) {
          ids[i - 1].edges.set(ids[i], length);
          ids[i].edges.set(ids[i - 1], length);
        }
      }
      decks.push({ key, index, roadClass: road.class, points: road.points, ids, elevation: road.elevation });
    });
  }
  for (const node of nodes.values()) {
    if (node.component) continue;
    const component = { nominal: 0, reach: 0 };
    const queue = [node];
    node.component = component;
    const frontier = [];
    for (const current of queue) {
      if (current.edges.size <= 1) {
        current.distance = 0;
        frontier.push(current);
      }
      for (const neighbor of current.edges.keys()) {
        if (neighbor.component) continue;
        neighbor.component = component;
        queue.push(neighbor);
      }
    }
    // Re-queue a node when a shorter weighted path is found.
    for (const current of frontier) {
      for (const [neighbor, edge] of current.edges) {
        const next = current.distance + edge;
        if (next >= neighbor.distance) continue;
        neighbor.distance = next;
        frontier.push(neighbor);
      }
    }
  }
  for (const { ids, elevation } of decks) {
    const component = ids[0].component;
    component.nominal = Math.max(component.nominal, elevation);
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1];
      const b = ids[i];
      component.reach = Math.max(component.reach, (a.distance + b.distance + (a.edges.get(b) ?? 0)) / 2);
    }
  }
  const tiles = {};
  for (const { key, index, roadClass, points, ids } of decks) {
    const { nominal, reach } = ids[0].component;
    const height = Number.isFinite(reach) ? Math.min(nominal, Math.max(0.8, reach * 0.17)) : nominal;
    const ramp = Math.max(6, height * 10.5);
    const samples = [];
    for (let i = 1; i < points.length; i++) {
      const a = ids[i - 1];
      const b = ids[i];
      const length = a.edges.get(b) ?? 0;
      if (!length) continue;
      const steps = Math.ceil(length / 5);
      for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
        const t = j / steps;
        const distance = Math.min(a.distance + t * length, b.distance + (1 - t) * length);
        const rise = Math.min(1, distance / ramp);
        const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t;
        const z = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t;
        const merge = Number((a.edges.size >= 3 && t * length < 10) || (b.edges.size >= 3 && (1 - t) * length < 10));
        samples.push([round(x), round(z), round(height * rise * rise * (3 - 2 * rise)), merge]);
      }
    }
    if (samples.length) (tiles[key] ??= []).push([index, roadClass, samples]);
  }
  const temp = new URL('flyovers.json.tmp', directory);
  await writeFile(temp, JSON.stringify({ signature, tiles }));
  await rename(temp, target);
  console.log(`Wrote ${decks.length} flyover profiles in ${Object.keys(tiles).length} tiles.`);
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
