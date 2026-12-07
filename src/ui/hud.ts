import { chunkUrl, type Chunk, type Point, type NamedPlace } from '../game/chunk';
import { placeKinds } from '../game/place-signs';
import type { Bike } from '../game/bike';
import type { GraphicsQuality } from '../game/environment';
import { destinations, sights } from '../game/landmarks';
import type { Navigation } from '../game/navigation';
import { CityMap, drawMinimap, MinimapView } from './maps';

type Destination = typeof destinations[number];

export class Hud {
  private readonly element = document.createElement('div');
  private readonly dialog: HTMLDialogElement;
  private readonly map: CityMap;
  private readonly minimap: HTMLCanvasElement;
  private readonly speed: HTMLElement;
  private readonly road: HTMLElement;
  private readonly place: HTMLElement;
  private readonly placeName: HTMLElement;
  private readonly placeKind: HTMLElement;
  private readonly bikeName: HTMLElement;
  private readonly boost: HTMLElement;
  private readonly slip: HTMLElement;
  private readonly timeLabel: HTMLElement;
  private readonly bearing: HTMLElement;
  private readonly status: HTMLElement;
  private readonly routeLabels: NodeListOf<HTMLElement>;
  private readonly clearButtons: NodeListOf<HTMLButtonElement>;
  private request?: Promise<void>;
  private nextMapFrame = 0;
  private readonly minimapView = new MinimapView();

  constructor(root: HTMLElement, onTravel: (destination: Destination) => void, onMapToggle: () => void,
    onWaypoint: (point: Point) => void, onSpawn: (point: Point) => void, onClear: () => void, onBikeSwitch: () => void,
    onTimeCycle: () => void, onQualityChange: (quality: GraphicsQuality) => void) {
    this.element.className = 'hud';
    this.element.innerHTML = `
      <div class="masthead">
        <div class="mast-label">FREE RIDE</div>
        <h1>Hyderabad<span>Roam</span></h1>
      </div>
      <div class="nav-panel">
        <div class="bearing" aria-label="Heading">N</div>
        <button type="button" class="map-button">City map <kbd>M</kbd></button>
      </div>
      <div class="mini-panel">
        <div class="mini-map"><canvas aria-label="Live minimap"></canvas><span class="north">N</span></div>
        <div class="route-panel"><span class="route-label">No waypoint</span><button type="button" class="clear-route" title="Clear waypoint (X)" aria-label="Clear waypoint" disabled>×</button></div>
        <div class="visual-panel">
          <button type="button" class="time-button" title="Change time of day (T)"><span>Daylight</span><kbd>T</kbd></button>
          <label class="quality-label">Graphics <select aria-label="Graphics quality"><option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option></select></label>
        </div>
      </div>
      <div class="instrument">
        <button type="button" class="bike-switch" aria-label="Switch bike (V)"><span>Street Bike</span><kbd>V</kbd></button>
        <div class="speedline"><strong>0</strong><span>km/h</span></div>
        <div class="boost" hidden>BOOST</div>
        <div class="tire-slip" hidden>TIRE SLIP</div>
        <div class="road-label">Tolichowki</div>
        <div class="near-place" hidden><span></span><bdi></bdi></div>
      </div>
      <div class="controls">
        <span><kbd>W</kbd> Throttle</span>
        <span><kbd>A</kbd><kbd>D</kbd> Steer</span>
        <span><kbd>S</kbd> Brake</span>
        <span><kbd>Shift</kbd> Commuter boost</span>
        <span><kbd>R</kbd> Snap to road</span>
      </div>
      <div class="notice" role="status"></div>
      <a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      <dialog aria-labelledby="map-title">
        <div class="map-header">
          <div><h2 id="map-title">Hyderabad map</h2><p>Click to set a waypoint. Triple-click to ride from the nearest road.</p></div>
          <button type="button" class="close-button">Close <kbd>Esc</kbd></button>
        </div>
        <div class="map-content">
          <div class="map-board">
            <canvas class="map-base" aria-hidden="true"></canvas>
            <canvas class="map-overlay" tabindex="0" aria-label="Click to set a waypoint or triple-click to spawn on the nearest road. Use arrow keys to pan, plus or minus to zoom, and Enter to set a waypoint at the center."></canvas>
            <span class="north">N</span>
            <div class="map-zoom"><button type="button" aria-label="Zoom in">+</button><button type="button" aria-label="Zoom out">−</button></div>
          </div>
          <aside class="map-sidebar">
            <div class="route-panel"><span class="route-label" role="status">No waypoint</span><button type="button" class="clear-route" disabled>Clear <kbd>X</kbd></button></div>
            <div class="stops" aria-label="Fast-travel destinations"><h3>Fast travel</h3></div>
          </aside>
        </div>
      </dialog>`;
    root.append(this.element);
    this.dialog = this.element.querySelector('dialog')!;
    this.minimap = this.element.querySelector('.mini-map canvas')!;
    this.map = new CityMap(this.dialog.querySelector('.map-base')!, this.dialog.querySelector('.map-overlay')!, onWaypoint, point => {
      this.dialog.close();
      onSpawn(point);
    });
    this.speed = this.element.querySelector('.speedline strong')!;
    this.road = this.element.querySelector('.road-label')!;
    this.place = this.element.querySelector('.near-place')!;
    this.placeName = this.place.querySelector('bdi')!;
    this.placeKind = this.place.querySelector('span')!;
    this.bikeName = this.element.querySelector('.bike-switch span')!;
    this.boost = this.element.querySelector('.boost')!;
    this.slip = this.element.querySelector('.tire-slip')!;
    this.timeLabel = this.element.querySelector('.time-button span')!;
    this.element.querySelector('.time-button')!.addEventListener('click', onTimeCycle);
    const quality = this.element.querySelector<HTMLSelectElement>('.quality-label select')!;
    quality.addEventListener('change', () => onQualityChange(quality.value as GraphicsQuality));
    this.element.querySelector('.bike-switch')!.addEventListener('click', onBikeSwitch);
    this.bearing = this.element.querySelector('.bearing')!;
    this.status = this.element.querySelector('.notice')!;
    this.routeLabels = this.element.querySelectorAll('.route-label');
    this.clearButtons = this.element.querySelectorAll('.clear-route');
    const board = this.dialog.querySelector('.map-board')!;
    const stops = this.dialog.querySelector('.stops')!;

    for (const destination of [...destinations, ...sights]) {
      const pin = document.createElement('button');
      pin.className = 'pin';
      pin.type = 'button';
      pin.title = destination.name;
      pin.setAttribute('aria-label', `Set waypoint to ${destination.name}`);
      pin.addEventListener('click', event => {
        if (event.detail) this.map.clickAt(event.clientX, event.clientY, destination.point);
        else {
          this.map.cancelClicks();
          onWaypoint(destination.point);
        }
      });
      board.append(pin);
      this.map.addPin(pin, destination.point);
    }

    for (const destination of destinations) {
      const stop = document.createElement('button');
      stop.className = 'stop';
      stop.type = 'button';
      const name = document.createElement('strong');
      name.textContent = destination.name;
      const hint = document.createElement('small');
      hint.textContent = destination.hint;
      stop.append(name, hint);
      stops.append(stop);
      stop.addEventListener('click', () => {
        this.dialog.close();
        onTravel(destination);
      });
    }
    this.element.querySelector('.map-button')!.addEventListener('click', () => this.toggleMap());
    this.element.querySelector('.close-button')!.addEventListener('click', () => this.dialog.close());
    this.dialog.querySelector('[aria-label="Zoom in"]')!.addEventListener('click', () => this.map.scale(1.5));
    this.dialog.querySelector('[aria-label="Zoom out"]')!.addEventListener('click', () => this.map.scale(1 / 1.5));
    for (const button of this.clearButtons) button.addEventListener('click', () => {
      this.map.cancelClicks();
      onClear();
    });
    this.dialog.addEventListener('close', () => {
      this.map.finishClicks();
      onMapToggle();
    });
    this.onOpen = onMapToggle;
  }

  private readonly onOpen: () => void;

  get mapOpen() { return this.dialog.open; }

  cancelMapClicks() { this.map.cancelClicks(); }

  toggleMap() {
    if (this.mapOpen) {
      this.dialog.close();
      return;
    }
    this.dialog.showModal();
    this.onOpen();
    this.map.drawBase();
    this.request ??= fetch(chunkUrl('overview')).then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('Map unavailable');
      this.map.setOverview(await response.json());
    }).catch(() => {
      this.request = undefined;
    });
  }

  update(bike: Bike, point: Point, road: string,
    navigation: Navigation, chunks: () => Iterable<Chunk>, time: number) {
    const speedLabel = String(Math.round(bike.speed * 3.6));
    if (this.speed.textContent !== speedLabel) this.speed.textContent = speedLabel;
    if (this.bikeName.textContent !== bike.modelName) this.bikeName.textContent = bike.modelName;
    if (this.boost.hidden === bike.boosting) this.boost.hidden = !bike.boosting;
    this.slip.hidden = bike.tireSlip < 0.28;
    if (this.road.textContent !== road) this.road.textContent = road;
    const sectors = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
    const sector = Math.round(bike.heading / (Math.PI / 4));
    const bearing = sectors[(sector % 8 + 8) % 8];
    if (this.bearing.textContent !== bearing) this.bearing.textContent = bearing;
    if (time < this.nextMapFrame) return;
    this.nextMapFrame = time + (this.mapOpen ? 80 : 42);
    const label = navigation.label;
    for (const element of this.routeLabels) if (element.textContent !== label) element.textContent = label;
    for (const button of this.clearButtons) button.disabled = !navigation.waypoint;
    if (this.mapOpen) this.map.drawOverlay(point, navigation);
    else {
      this.minimapView.follow(point, bike.speed, bike.heading, time);
      drawMinimap(this.minimap, point, bike.heading, navigation, chunks(), this.minimapView);
    }
  }

  setTime(name: string) {
    this.timeLabel.textContent = name;
  }

  setPlace(place?: NamedPlace) {
    this.place.hidden = !place;
    if (!place) return;
    this.placeKind.textContent = placeKinds[place.kind].label;
    this.placeName.textContent = place.en ?? place.name;
    this.placeName.title = place.te ?? place.name;
  }

  message(text: string) {
    this.status.textContent = text;
    this.status.hidden = !text;
  }

}
