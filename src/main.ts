import { updateUrbanLighting } from './game/urban-details';
import {
  CircleGeometry, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, Scene, WebGLRenderer,
} from 'three';
import { Bike } from './game/bike';
import type { Point } from './game/chunk';
import { ChaseCamera } from './game/camera';
import { destinations } from './game/landmarks';
import { Navigation } from './game/navigation';
import { ChunkStreamer } from './game/streamer';
import { Environment, qualitySettings, type GraphicsQuality } from './game/environment';
import { updateStreetLighting } from './game/street-fixtures';
import { TireMarks } from './game/tire-marks';
import { setSurfaceDetail, setSurfaceNight } from './game/surface-polish';
import { tileIndex, tileKey, worldBounds } from './game/geography.mjs';
import { Hud } from './ui/hud';
import './ui/style.css';

const root = document.querySelector<HTMLElement>('#game')!;
const keys = new Set<string>();
const binding = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'ShiftLeft', 'ShiftRight', 'KeyE']);
let destination = destinations[0];
let arrival = 0;
let changingLocation = false;
let streamer: ChunkStreamer | undefined;
let camera: ChaseCamera;
let bike: Bike;
let environment: Environment | undefined;
let graphics: GraphicsQuality = 'medium';
let applyQuality: (() => void) | undefined;
let displayedRoad = destination.name;
let noticeTimer = 0;
const navigation = new Navigation();
const currentPoint = (): Point => [bike.body.position.x, bike.body.position.z];
const nearby = () => streamer?.loadedChunks() ?? [];
const sampleRoad = (x: number, z: number, height: number) => streamer?.nearestRoad(x, z, 12, height);
const sweep = (x: number, z: number, height: number, dx: number, dz: number) => streamer?.sweep(x, z, height, dx, dz);
const hud = new Hud(root, stop => void travel(stop), () => {
  keys.clear();
  bike?.releaseBoost();
}, point => navigation.set(point, currentPoint()), point => void spawnAt(point), () => navigation.clear(),
() => bike?.switchMode(), cycleTime, quality => {
  graphics = quality;
  applyQuality?.();
});

function cycleTime() {
  if (!environment) return;
  environment.cycle();
  hud.setTime(environment.name);
}

function message(text: string, duration = 0) {
  clearTimeout(noticeTimer);
  hud.message(text);
  if (duration) noticeTimer = window.setTimeout(() => hud.message(''), duration);
}

async function travel(stop: typeof destinations[number]) {
  const [x, z] = stop.arrivalPoint ?? stop.point;
  const sequence = ++arrival;
  destination = stop;
  displayedRoad = stop.name;
  keys.clear();
  changingLocation = true;
  bike.place(x, z);
  camera.reset(bike);
  streamer?.update(x, z);
  if (streamer) message(`Loading ${stop.name}…`);
  await streamer?.settle();
  if (sequence !== arrival) return;
  const target = streamer?.nearestRoad(x, z);
  if (target) {
    const heading = stop.facePin ? Math.atan2(stop.point[0] - target.x, stop.point[1] - target.z) : target.heading;
    const lane = streamer?.lanePosition(target, target.heading) ?? target;
    bike.place(x, z, { ...lane, heading });
    camera.reset(bike, stop.arrivalPoint ? 1.2 : 0);
    streamer?.update(target.x, target.z);
  }
  changingLocation = false;
  navigation.relocate(currentPoint());
  if (streamer) message(target ? stop.name : `Local roads are unavailable near ${stop.name}.`, 2400);
}

async function spawnAt([x, z]: Point) {
  if (!streamer) {
    message('The Hyderabad map is still loading.', 1800);
    return;
  }
  const sequence = ++arrival;
  changingLocation = true;
  keys.clear();
  message('Finding the nearest road…');
  try {
    const target = await streamer.findNearestRoad(x, z);
    if (sequence !== arrival) return;
    if (!target) {
      message('No drivable road was found.', 2400);
      return;
    }
    bike.place(x, z, target);
    displayedRoad = target.road.name ?? 'Local road';
    camera.reset(bike);
    streamer.update(target.x, target.z);
    await streamer.settle();
    if (sequence !== arrival) return;
    const lane = streamer.lanePosition(target, target.heading);
    bike.place(x, z, lane);
    camera.reset(bike);
    navigation.relocate(currentPoint());
    message(target.road.name ? `Spawned on ${target.road.name}` : 'Spawned on the nearest road', 2000);
  } catch {
    if (sequence === arrival) message('The destination map data could not be loaded.', 2400);
  } finally {
    if (sequence === arrival) changingLocation = false;
  }
}

async function snapToRoad() {
  if (changingLocation || !streamer) return;
  changingLocation = true;
  const sequence = arrival;
  try {
    const { x, z } = bike.body.position;
    const road = await streamer.findNearestRoad(x, z, bike.body.position.y - 0.19);
    if (sequence !== arrival) return;
    if (!road) {
      message('No drivable road was found.', 2400);
      return;
    }
    const backwards = Math.cos(road.heading - bike.heading) < 0;
    bike.place(x, z, streamer.lanePosition(road, road.heading + (backwards ? Math.PI : 0)), true);
    navigation.relocate(currentPoint());
    camera.reset(bike);
    streamer.update(road.x, road.z);
    message(road.road.name ? `On ${road.road.name}` : 'On the nearest road', 1800);
  } catch {
    if (sequence === arrival) message('The nearby map data could not be loaded.', 2400);
  } finally {
    if (sequence === arrival) changingLocation = false;
  }
}

async function start() {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.domElement.setAttribute('aria-label', 'Third-person view of Hyderabad');
  renderer.domElement.className = 'view';
  root.prepend(renderer.domElement);
  const scene = new Scene();
  const lighting = new Environment(scene, renderer);
  environment = lighting;
  const city = new Group();
  scene.add(city);
  const [west, north] = worldBounds.min;
  const [east, south] = worldBounds.max;
  const ground = new Mesh(new PlaneGeometry(east - west + 6000, south - north + 6000), new MeshStandardMaterial({ color: 0x9b957d }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((east + west) / 2, -0.025, (north + south) / 2);
  ground.receiveShadow = true;
  scene.add(ground);

  bike = new Bike();
  camera = new ChaseCamera();
  scene.add(bike.body);
  const shadow = new Mesh(new CircleGeometry(1, 24), new MeshBasicMaterial({ color: 0x202629, transparent: true, opacity: 0.16, depthWrite: false }));
  shadow.geometry.rotateX(-Math.PI / 2);
  shadow.scale.set(0.42, 1, 1.18);
  scene.add(shadow);
  const tireMarks = new TireMarks();
  scene.add(tireMarks.mesh);

  const ceiling = () => Math.min(window.devicePixelRatio || 1, qualitySettings[graphics].cap);
  let resolution = ceiling();
  function resize() {
    const { clientWidth: width, clientHeight: height } = root;
    renderer.setPixelRatio(resolution);
    renderer.setSize(width, height);
    camera.resize(width, height);
  }
  resize();
  applyQuality = () => {
    resolution = ceiling();
    lighting.quality(graphics);
    setSurfaceDetail(graphics === 'low' ? 0 : graphics === 'medium' ? 0.62 : 1);
    streamer?.setPropDensity(qualitySettings[graphics].density);
    resize();
  };
  applyQuality();
  window.addEventListener('resize', resize);
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('visibilitychange', () => keys.clear());
  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code === 'KeyM' && !event.repeat) {
      event.preventDefault();
      hud.toggleMap();
      return;
    }
    if (event.code === 'KeyX' && !event.repeat) {
      hud.cancelMapClicks();
      navigation.clear();
      return;
    }
    if (event.code === 'KeyT' && !event.repeat) {
      cycleTime();
      return;
    }
    if (event.target instanceof HTMLSelectElement && (event.code === 'Space' || event.code.startsWith('Arrow'))) return;
    if (hud.mapOpen || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    if (event.code === 'KeyV' && !event.repeat) {
      bike.switchMode();
      return;
    }
    if (binding.has(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    }
    if (event.code === 'KeyR' && !event.repeat) void snapToRoad();
  });
  window.addEventListener('keyup', event => keys.delete(event.code));

  const startPoint = destinations[0].point;
  bike.place(...startPoint);
  camera.reset(bike);
  message('Loading Hyderabad…');
  let previous = performance.now();
  let previousRegion = '';
  let nextStreamCheck = 0;
  let nextPlaceCheck = 0;
  let frameTime = 16.7;
  let nextResolutionCheck = previous + 1400;
  renderer.setAnimationLoop(time => {
    const elapsed = time - previous;
    const dt = Math.min(0.14, Math.max(0, elapsed / 1000));
    previous = time;
    if (!hud.mapOpen && !changingLocation) {
      const steps = Math.max(1, Math.ceil(dt / 0.033));
      let road;
      for (let i = 0; i < steps; i++) {
        road = bike.update(dt / steps, keys, sampleRoad, sweep);
        tireMarks.update(bike, Boolean(road));
      }
      displayedRoad = road ? (road.road.name ?? 'Local road') : destination.name;
      camera.update(bike, dt);
    }
    const { x, y, z } = bike.body.position;
    const region = tileKey(tileIndex(x), tileIndex(z));
    if (region !== previousRegion || time >= nextStreamCheck) {
      streamer?.update(x, z);
      previousRegion = region;
      nextStreamCheck = time + 500;
    }
    shadow.position.set(x, y + 0.011, z);
    shadow.rotation.y = bike.heading;
    const point: Point = [x, z];
    if (!changingLocation) navigation.update(point, time);
    hud.update(bike, point, displayedRoad, navigation, nearby, time);
    if (!hud.mapOpen) {
      if (elapsed > 0) frameTime += (Math.min(elapsed, 140) - frameTime) * 0.075;
      lighting.update(bike.body.position, time, Math.min(0.28, elapsed / 1000), frameTime);
      bike.updateLights(lighting.night, dt);
      updateStreetLighting(lighting.night);
      updateUrbanLighting(lighting.night);
      setSurfaceNight(lighting.night);
      streamer?.updateSigns(x, z, graphics === 'low' ? 115 : graphics === 'medium' ? 160 : 215, lighting.night);
      if (time >= nextPlaceCheck) {
        hud.setPlace(streamer?.nearestPlace(x, z, bike.heading));
        nextPlaceCheck = time + 150;
      }
      if (time >= nextResolutionCheck) {
        const max = ceiling();
        const min = Math.min(max, qualitySettings[graphics].floor);
        const adjusted = frameTime > 23 ? Math.max(min, resolution - (frameTime > 45 ? 0.21 : 0.12))
          : frameTime < 17.2 ? Math.min(max, resolution + 0.08) : resolution;
        if (adjusted !== resolution) {
          resolution = adjusted;
          resize();
        }
        nextResolutionCheck = time + 1600;
      }
      renderer.render(scene, camera.camera);
    }
  });
  try {
    streamer = await ChunkStreamer.create(city);
    streamer.setPropDensity(qualitySettings[graphics].density);
    await travel(destination);
  } catch (error) {
    message(error instanceof Error ? error.message : 'The Hyderabad map could not be loaded.');
  }
}

void start().catch(error => {
  console.error(error);
  message('The 3D view could not start. Check that WebGL is available.');
});
