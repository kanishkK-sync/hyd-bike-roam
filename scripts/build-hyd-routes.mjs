import { createHash } from 'node:crypto';
import { open, readFile, rename, writeFile } from 'node:fs/promises';
import { chunkSize } from '../src/game/geography.mjs';
import { drivableClass } from '../src/game/road-classes.mjs';

const folder = new URL('../public/chunks/', import.meta.url);
const manifestFile = new URL('manifest.json', folder);
const destination = new URL('routes.bin', folder);
const temporary = new URL('routes.bin.tmp', folder);
const magic = 0x31525948; // HYR1

async function build() {
  let manifestSource;
  try {
    manifestSource = await readFile(manifestFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.log('Hyderabad tiles are missing. Run npm run build:chunks to generate the routing graph.');
    return;
  }
  const manifest = JSON.parse(manifestSource);
  if (manifest.version !== 1 || manifest.chunkSize !== chunkSize || !Array.isArray(manifest.tiles)) {
    throw new Error('Unsupported Hyderabad tile manifest.');
  }
  const hash = createHash('sha256').update(manifestSource).digest().subarray(0, 16);
  if (!process.argv.includes('--force')) {
    try {
      const file = await open(destination);
      try {
        const header = Buffer.alloc(28);
        await file.read(header, 0, header.length, 0);
        const expectedSize = 28 + (header.readUInt32LE(4) * 4 + header.readUInt32LE(8) + 1) * 4;
        if (header.readUInt32LE(0) === magic && header.subarray(12).equals(hash)
          && (await file.stat()).size === expectedSize) {
          console.log('Hyderabad routing graph is up to date.');
          return;
        }
      } finally {
        await file.close();
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const points = [];
  const ids = new Map();
  const neighbors = [];
  const node = (x, z) => {
    const key = `${x}:${z}`;
    const known = ids.get(key);
    if (known !== undefined) return known;
    const id = neighbors.length;
    ids.set(key, id);
    points.push(x, z);
    neighbors.push([]);
    return id;
  };
  for (const tileKey of manifest.tiles) {
    const tile = JSON.parse(await readFile(new URL(`${tileKey}.json`, folder), 'utf8'));
    for (const road of tile.roads) {
      if (!drivableClass.test(road.class)) continue;
      let previous;
      for (const [x, z] of road.points) {
        const current = node(Math.round((x + tile.x * chunkSize) * 100), Math.round((z + tile.z * chunkSize) * 100));
        if (previous !== undefined && previous !== current && !neighbors[previous].includes(current)) {
          neighbors[previous].push(current);
          neighbors[current].push(previous);
        }
        previous = current;
      }
    }
  }

  const count = neighbors.length;
  const links = neighbors.reduce((sum, list) => sum + list.length, 0);
  const header = Buffer.alloc(28);
  header.writeUInt32LE(magic, 0);
  header.writeUInt32LE(count, 4);
  header.writeUInt32LE(links, 8);
  hash.copy(header, 12);
  const coordinates = Int32Array.from(points);
  const offsets = new Uint32Array(count + 1);
  const targets = new Uint32Array(links);
  const components = new Uint32Array(count);
  for (let id = 0; id < count; id++) {
    targets.set(neighbors[id], offsets[id]);
    offsets[id + 1] = offsets[id] + neighbors[id].length;
    if (components[id]) continue;
    const stack = [id];
    components[id] = id + 1;
    while (stack.length) {
      for (const neighbor of neighbors[stack.pop()]) {
        if (components[neighbor]) continue;
        components[neighbor] = id + 1;
        stack.push(neighbor);
      }
    }
  }
  await writeFile(temporary, Buffer.concat([header, ...[coordinates, offsets, targets, components].map(array => Buffer.from(array.buffer))]));
  await rename(temporary, destination);
  console.log(`Hyderabad routing graph: ${count.toLocaleString()} nodes, ${(links / 2).toLocaleString()} road segments.`);
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
