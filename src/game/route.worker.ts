import { RoadGraph, type RouteRequest, type RouteResponse } from './road-graph';

let graph: Promise<RoadGraph> | undefined;

self.addEventListener('message', async ({ data }: MessageEvent<RouteRequest>) => {
  const { id, graphUrl, start, waypoint } = data;
  let response: RouteResponse;
  try {
    graph ??= fetch(graphUrl).then(async result => {
      if (!result.ok) throw new Error('The local routing graph is unavailable.');
      return new RoadGraph(await result.arrayBuffer());
    }).catch(error => {
      graph = undefined;
      throw error;
    });
    const local = await graph;
    response = { id, path: local.route(start, waypoint) };
  } catch (error) {
    response = { id, error: error instanceof Error ? error.message : 'Unable to calculate route.' };
  }
  self.postMessage(response);
});
