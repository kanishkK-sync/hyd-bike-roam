export const drivableClass = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|living_street|road|track)(_link)?$/;

export const arterialClass = /^(motorway|trunk|primary|secondary)$/;
const pavedSidewalk = /^(trunk|primary|secondary|tertiary|unclassified|residential|living_street)$/;
const widths = {
  motorway: 21, trunk: 19, primary: 17, secondary: 13.6, tertiary: 9.2,
  unclassified: 7.6, residential: 7.4, living_street: 6.2, road: 7.4, service: 4.6, track: 3.8,
};

/** @param {{class: string}} road */
export function roadWidth(road) {
  if (road.class.endsWith('_link') && drivableClass.test(road.class)) return 7.2;
  return Object.hasOwn(widths, road.class) ? widths[road.class] : 1.7;
}

/** @param {{class: string, elevation?: number}} road */
export function sidewalkWidth(road) {
  if (road.elevation || !pavedSidewalk.test(road.class)) return 0;
  return arterialClass.test(road.class) ? 1.9 : 1.2;
}

/** @param {{class: string, elevation?: number}} road */
export function roadEdge(road) {
  return Math.max(0.35, sidewalkWidth(road) + 0.13);
}
