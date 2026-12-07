import { drivableClass } from './road-classes.mjs';
export { roadWidth } from './road-classes.mjs';

export type Point = [number, number];

export interface LineFeature {
  name?: string;
  class: string;
  line?: 'red' | 'blue' | 'green';
  elevation?: number;
  oneWay?: boolean;
  points: Point[];
}

export interface AreaFeature {
  name?: string;
  height?: number;
  commercial?: boolean;
  rings: Point[][];
}

export type PlaceKind = 'building' | 'shop' | 'food' | 'mall' | 'hospital' | 'cinema';

export interface NamedPlace {
  kind: PlaceKind;
  name: string;
  en?: string;
  te?: string;
  point: Point;
}

export interface TransitStop { name?: string; en?: string; te?: string; point: Point; }
export interface MetroStation extends TransitStop { name: string; line: 'red' | 'blue' | 'green'; lines: string[]; source?: string; }

export interface Chunk {
  x: number;
  z: number;
  roads: LineFeature[];
  metro: LineFeature[];
  water: (AreaFeature | LineFeature)[];
  parks: AreaFeature[];
  buildings: AreaFeature[];
  roadClearance?: number;
  places?: NamedPlace[];
  stations?: MetroStation[];
  busStops?: TransitStop[];
}

export interface Overview {
  roads: Point[][];
  water: Point[][][];
}

export const chunkUrl = (file: string) => `${import.meta.env.BASE_URL}chunks/${file}.json`;

export const isRidable = (road: Pick<LineFeature, 'class'>) => drivableClass.test(road.class);

