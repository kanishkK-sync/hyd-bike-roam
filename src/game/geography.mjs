export const origin = { lat: 17.3850, lon: 78.4867 };
export const bounds = { south: 17.25, north: 17.56, west: 78.25, east: 78.62 };
export const chunkSize = 1000;

const metersPerDegree = Math.PI * 6371008.8 / 180;
const longitudeScale = metersPerDegree * Math.cos(origin.lat * Math.PI / 180);

// World X points east. World Z points south.
export function project(lat, lon) {
  return [(lon - origin.lon) * longitudeScale, (origin.lat - lat) * metersPerDegree];
}

export const worldBounds = {
  min: project(bounds.north, bounds.west),
  max: project(bounds.south, bounds.east),
};

export function tileIndex(value) {
  return Math.floor(value / chunkSize);
}

export function tileKey(x, z) {
  return `${x}_${z}`;
}
