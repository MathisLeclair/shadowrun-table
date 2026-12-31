// The 3D scene of one vehicle. Loaded only when the 3D window opens (VehicleView.tsx imports it on demand), so three.js
// is never in the main bundle. One scene at a time; dispose() gives all its memory back.
// Material names the packs use: `paint` and `paint_upper` (repainted), `glass…` (clearer from a seat), `in_…` (inside).
import {
  ACESFilmicToneMapping, AnimationMixer, Box3, BoxGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight, Fog, GridHelper, Group, MathUtils,
  Mesh, MeshStandardMaterial, PMREMGenerator, PerspectiveCamera, PointLight, Quaternion, RedFormat, SRGBColorSpace, Scene, Texture, Vector3, WebGLRenderer,
} from 'three';
import type { AnimationAction, Material, Object3D, WebGLRenderTarget } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { readInfo, type VehicleInfo } from './info.ts';
import { MountView, type ShownMount } from './mount-view.ts';
import { readParts, readPlaces, type MountPart, type MountPlace, type Point } from '../../../shared/mount-places.ts';
import type { VehicleLook } from '../../../shared/types.ts';

/** What the window's buttons show. */
export interface SceneState {
  /** Turning by itself. */
  turning: boolean;
  /** Seat looked from (its label), null = outside. */
  seat: string | null;
  /** Moving parts that are on. */
  on: Record<string, boolean>;
  engines: boolean;
  driving: boolean;
  /** A mount hangs under the vehicle: worth a look from below. */
  below: boolean;
}
/** No WebGL on this device or in this browser. */
export class No3D extends Error {}

interface Clip {
  action: AnimationAction;
  duration: number;
  on: boolean;
  k: number;
  /** How far it may go (less than 1 with a gun standing on it). */
  max: number;
}
interface Spinner {
  node: Object3D;
  axis: 'X' | 'Y' | 'Z';
  rate: number;
  v: number;
}

const PAINT_RE = /^paint(_upper)?(?:\.\d+)?$/;
const WHEEL_RE = /^(?:wheel_\d|roll_)/;
const BG = '#14171b';

/** GET with progress (0…1), stopped by the signal. */
async function download(url: string, signal: AbortSignal, onProgress?: (k: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total || !onProgress) return res.arrayBuffer();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onProgress(Math.min(1, size / total));
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all.buffer;
}

export class VehicleScene {
  info: VehicleInfo = readInfo(null);
  /** Real length, height and width, in metres. */
  dims = { length: 0, width: 0, height: 0 };
  canPaint = false;
  hasWheels = false;
  /** Places for weapon mounts; null when the pack has none. */
  places: MountPlace[] | null = null;
  state: SceneState = { turning: false, seat: null, on: {}, engines: false, driving: false, below: false };
  onChange: (s: SceneState) => void = () => {};
  /** The graphics card gave up (driver reset, too many 3D pages). */
  onLost: () => void = () => {};
  /** After each drawn frame: labels over the picture follow it. */
  onDraw: () => void = () => {};

  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly cam = new PerspectiveCamera(35, 1, 0.1, 100);
  private readonly ctl: OrbitControls;
  private readonly env: WebGLRenderTarget;
  private readonly observer: ResizeObserver;
  private readonly host: HTMLElement;
  private model: Group | null = null;
  private mixer: AnimationMixer | null = null;
  private readonly materials = new Set<Material>();
  private readonly factory = new Map<MeshStandardMaterial, Color>();
  private readonly glass = new Map<Material, number>();
  private readonly nodes = new Map<string, Object3D>();
  private readonly clips: Record<string, Clip> = {};
  private spinners: Spinner[] = [];
  private wheels: Array<{ node: Object3D; dir: number }> = [];
  private bulbs: Array<{ light: PointLight; power: number }> = [];
  private readonly city = new Group();
  /** Ground and grid: hidden to look from below. */
  private readonly ground = new Group();
  private mounts: MountView | null = null;
  private parts: Record<string, MountPart> = {};
  private partsUrl = '';
  private readonly libs = new Map<string, Promise<Group>>();
  private readonly stop = new AbortController();
  private grid: GridHelper | null = null;
  private readonly mid = new Vector3();
  private readonly half = new Vector3(1, 1, 1);
  private size = 1;
  private cell = 1;
  private goal = 0;
  private aimed = 0;
  private road = 0;
  private last = 0;
  private dirty = 2;
  private dead = false;

  private constructor(host: HTMLElement) {
    this.host = host;
    try {
      this.renderer = new WebGLRenderer({ antialias: true });
    } catch (err) {
      throw new No3D((err as Error).message);
    }
    const r = this.renderer;
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.toneMapping = ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.domElement.addEventListener('webglcontextlost', this.lost);
    host.append(r.domElement);
    const pmrem = new PMREMGenerator(r);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.env.texture;
    this.ctl = new OrbitControls(this.cam, r.domElement);
    this.ctl.enableDamping = !this.still;
    this.ctl.autoRotateSpeed = 0.9;
    this.ctl.addEventListener('start', this.grabbed);
    this.observer = new ResizeObserver(() => this.fit());
  }

  /** Download and show a model in `host`. Throws No3D, or the signal's AbortError. */
  static async open(host: HTMLElement, look: VehicleLook, signal: AbortSignal, onProgress?: (k: number) => void): Promise<VehicleScene> {
    const s = new VehicleScene(host);
    try {
      const json = (url?: string): Promise<unknown> | null =>
        (url ? fetch(url, { signal }).then((r) => (r.ok ? r.json() : null)).catch((e) => { if (signal.aborted) throw e; return null; }) : null);
      // Without its description a model still shows: only its seats, moving parts and mounts are missing.
      const [glb, info, mounts, parts] = await Promise.all([download(look.model, signal, onProgress), json(look.info), json(look.mounts), json(look.parts)]);
      if (look.parts) {
        s.places = readPlaces(mounts);
        s.parts = readParts(parts);
        s.partsUrl = look.parts.slice(0, look.parts.lastIndexOf('/') + 1);
      }
      await s.build(glb, readInfo(info), look.entry);
      signal.throwIfAborted();
      return s;
    } catch (err) {
      s.dispose();
      throw err;
    }
  }

  // ---- building ----

  private async build(glb: ArrayBuffer, info: VehicleInfo, entry?: string): Promise<void> {
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(glb, '');
    if (this.dead) return;
    this.info = info;
    const model = (this.model = gltf.scene);
    this.scene.add(model);
    const solids: Mesh[] = [];
    model.traverse((o) => {
      if (!this.nodes.has(o.name)) this.nodes.set(o.name, o);
      if ((o as Mesh).isMesh) solids.push(o as Mesh);
    });
    for (const [name, ids] of Object.entries(info.show)) {
      const n = this.nodes.get(name);
      if (n) n.visible = !!entry && ids.includes(entry);
    }
    for (const o of solids) {
      o.castShadow = o.receiveShadow = true;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) this.prepare(m as MeshStandardMaterial);
    }
    this.canPaint = this.factory.size > 0;

    model.updateMatrixWorld(true);
    const box = new Box3();
    for (const o of solids) if (visible(o)) box.expandByObject(o);
    if (box.isEmpty()) box.set(new Vector3(-1, 0, -1), new Vector3(1, 1, 1));
    const size = box.getSize(new Vector3());
    box.getCenter(this.mid);
    this.half.copy(size).multiplyScalar(0.5);
    const S = (this.size = Math.max(size.x, size.y, size.z, 0.01));
    this.dims = { length: size.z * info.scale, width: size.x * info.scale, height: size.y * info.scale };
    this.stage(box, size, S);

    this.mixer = new AnimationMixer(model);
    this.info.acts = info.acts.filter(({ id }) => {
      const clip = gltf.animations.find((x) => x.name === id);
      if (!clip) return false;
      const action = this.mixer!.clipAction(clip);
      action.play();
      action.paused = true;
      this.clips[id] = { action, duration: clip.duration || 0.01, on: false, k: 0, max: 1 };
      this.state.on[id] = false;
      return true;
    });
    this.mixer.update(0);
    this.airbags();
    if (this.places) {
      this.mounts = new MountView({ scene: model, nodes: this.nodes, scale: info.scale, load: this.loadPart, isPaint: (m) => PAINT_RE.test(m.name) }, this.places);
    }
    const all = [...this.nodes.values()];
    this.spinners = info.spin.flatMap(({ node, axis, rate }) =>
      all.filter((o) => o.name.startsWith(node) && !inside(o, (n) => n.startsWith(node))).map((o) => ({ node: o, axis, rate, v: 0 })));
    const isWheel = (n: string) => WHEEL_RE.test(n);
    this.wheels = all.filter((o) => isWheel(o.name) && !inside(o, isWheel)).map((node) => ({
      node, dir: Math.sign(new Vector3(0, 0, 1).applyQuaternion(node.getWorldQuaternion(new Quaternion())).x) || 1,
    }));
    this.hasWheels = this.wheels.length > 0;
    if (!this.spinners.length) this.info.spin = [];
    if (info.aim && !this.nodes.has(info.aim.node)) this.info.aim = null;

    this.outside();
    this.observer.observe(this.host);
    this.fit();
    if (!this.still) this.turn(true);
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }

  /** An add-on part of the pack, downloaded once. */
  private readonly loadPart = (id: string): Promise<Group> => {
    let p = this.libs.get(id);
    if (!p) {
      p = download(`${this.partsUrl}${id}.glb`, this.stop.signal).then((b) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(b, '')).then(({ scene }) => {
        scene.traverse((o) => {
          if (!(o as Mesh).isMesh) return;
          o.castShadow = o.receiveShadow = true;
          for (const m of [(o as Mesh).material].flat() as MeshStandardMaterial[]) this.shading(m);
        });
        return scene;
      });
      p.catch(() => this.libs.delete(id)); // tried again next time
      this.libs.set(id, p);
    }
    return p;
  };

  /** Show the weapon mounts. Rejects when a part cannot be downloaded (the others of before stay). */
  async setMounts(list: ShownMount[]): Promise<void> {
    if (!this.mounts || !this.places) return;
    if (!(await this.mounts.show(list, this.places, this.parts)) || this.dead) return;
    for (const [id, c] of Object.entries(this.clips)) c.max = this.mounts.stops[id] ?? 1;
    if (!this.mounts.below && !this.ground.visible) this.outside();
    this.changed({ below: this.mounts.below });
  }

  /** Point the guns (degrees: heading to the left, elevation up); each stops before it would hit its own vehicle. */
  aimGuns(yaw: number, pitch: number): void {
    this.mounts?.aim(yaw, pitch);
    this.dirty = 2;
  }

  private shading(m: MeshStandardMaterial): void {
    // One channel is enough for the shading map: a quarter of the graphics memory.
    if (m.aoMap && m.aoMap !== m.roughnessMap && m.aoMap !== m.metalnessMap && m.aoMap.format !== RedFormat) {
      m.aoMap.format = RedFormat;
      m.aoMap.needsUpdate = true;
    }
  }

  private prepare(m: MeshStandardMaterial): void {
    if (this.materials.has(m)) return;
    this.materials.add(m);
    m.aoMapIntensity = m.name.startsWith('in_') ? 0.85 : 1.15;
    this.shading(m);
    if (/^in_(?:ui|light|holo)/.test(m.name)) m.emissiveIntensity *= 0.5;
    if (/glass/.test(m.name)) this.glass.set(m, m.opacity);
    if (PAINT_RE.test(m.name) && m.color) this.factory.set(m, m.color.clone());
  }

  /** Ground, sun, distances, lamps inside, and the city seen from the seats. */
  private stage(box: Box3, size: Vector3, S: number): void {
    const { water, sky } = this.info;
    const wet = water !== null;
    this.scene.background = new Color(BG);
    this.scene.fog = new Fog(BG, S * 2.4, S * 6);
    const sun = new DirectionalLight('#fff3e0', 2.6);
    const R = S * 0.75;
    sun.position.set(R, R * 1.5, R * 0.8).add(new Vector3(this.mid.x, 0, this.mid.z));
    sun.target.position.set(this.mid.x, 0, this.mid.z);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048);
    sun.shadow.normalBias = 0.005 * S;
    Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: S * 0.01, far: R * 5 });
    this.scene.add(sun, sun.target);
    // A model whose feet are not at 0 (custom packs) still stands on the ground; one that flies hovers above it.
    const floor = wet ? water : sky ? Math.min(0, box.min.y) : box.min.y;
    const ground = new Mesh(new CircleGeometry(S * 7, 48), new MeshStandardMaterial({ color: wet ? '#12262e' : '#24282d', roughness: wet ? 0.25 : 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(this.mid.x, floor, this.mid.z);
    ground.receiveShadow = true;
    this.ground.add(ground);
    this.scene.add(this.ground);
    this.cell = S > 10 ? 2 : S > 4 ? 1 : 0.5;
    if (!wet) {
      this.grid = new GridHelper(this.cell * 40, 40, '#3b424a', '#2c3137');
      this.grid.position.y = floor + 0.003;
      this.ground.add(this.grid);
    }
    this.bulbs = this.info.lights.map(({ pos, power }) => {
      const light = new PointLight('#fff0dc', 0, Math.max(5, S * 0.8), 1.6);
      light.position.set(...pos);
      this.scene.add(light);
      return { light, power };
    });
    this.city.visible = false;
    this.scene.add(this.city);
    if (this.info.seats.length) this.buildCity(Math.max(13, size.x * 0.5 + 10), sky ? 40 : 0);
  }

  private buildCity(far: number, below: number): void {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const x = c.getContext('2d');
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    if (x) {
      x.fillStyle = '#000';
      x.fillRect(0, 0, 64, 128);
      for (let j = 4; j < 124; j += 8) {
        for (let i = 4; i < 60; i += 8) {
          if (rnd() >= 0.42) continue;
          x.fillStyle = ['#ffd9a0', '#bfe6ff', '#ff9d6b', '#8fd8d0'][Math.floor(rnd() * 4)];
          x.globalAlpha = 0.35 + rnd() * 0.65;
          x.fillRect(i, j, 5, 4);
        }
      }
    }
    const map = new CanvasTexture(c);
    map.colorSpace = SRGBColorSpace;
    const m = new MeshStandardMaterial({ color: '#20262f', roughness: 0.9, emissive: '#fff', emissiveMap: map, emissiveIntensity: 0.8 });
    for (let i = 0; i < 44; i++) {
      const h = 9 + rnd() * 26;
      const b = new Mesh(new BoxGeometry(6 + rnd() * 3, h, 6.5), m);
      b.position.set((i % 2 ? 1 : -1) * (far + rnd() * 5), h / 2 - below, (i >> 1) * 8 - 88);
      this.city.add(b);
    }
  }

  // ---- buttons ----

  private changed(patch: Partial<SceneState> = {}): void {
    this.state = { ...this.state, ...patch };
    this.dirty = 2;
    if (!this.dead) this.onChange(this.state);
  }

  /** '#rrggbb', or null = the model's own paint. */
  setPaint(color: string | null): void {
    for (const [m, own] of this.factory) {
      if (color) m.color.set(color).multiplyScalar(m.name.startsWith('paint_upper') ? 0.8 : 1);
      else m.color.copy(own);
    }
    this.mounts?.repaint();
    this.dirty = 2;
  }

  turn(on: boolean): void {
    this.ctl.autoRotate = on && !this.state.seat;
    this.changed({ turning: this.ctl.autoRotate });
  }

  /** Back outside: from the front quarter, from above, or from below (without the ground). */
  outside(from: 'front' | 'top' | 'below' = 'front'): void {
    const top = from === 'top', below = from === 'below';
    const S = this.size;
    Object.assign(this.ctl, { minDistance: S * 0.3, maxDistance: S * 4.5, enablePan: true, enableZoom: true, rotateSpeed: 1, minPolarAngle: 0, maxPolarAngle: below ? Math.PI : Math.PI / 2 - 0.02 });
    this.ground.visible = !below;
    Object.assign(this.cam, { fov: 35, near: S * 0.01, far: S * 20 });
    this.ctl.target.copy(this.mid);
    const wide = Math.max(1, 1.25 / this.cam.aspect);
    if (top) this.cam.position.set(this.mid.x, this.mid.y + (S * 2) / Math.min(1, this.cam.aspect), this.mid.z + 0.001 * S);
    else if (below) this.cam.position.set(0.8, -0.75, 1.1).multiplyScalar(S * Math.min(2, wide)).add(this.mid);
    else this.cam.position.set(1, 0.38, 1.35).multiplyScalar(S * Math.min(2, wide)).add(this.mid);
    this.cam.updateProjectionMatrix();
    this.ctl.update();
    this.changed({ seat: null });
    this.ambience();
    if (from !== 'front') this.turn(false);
  }

  /** Close to one weapon mount. */
  lookAt(mountId: string): void {
    const s = this.mounts?.spot(mountId);
    if (!s) return;
    this.outside(s.dir === 'down' ? 'below' : 'front');
    this.turn(false);
    const from = { up: [0.8, 0.45, 0.9], down: [0.8, -0.45, 0.9], left: [1, 0.3, 0.45], right: [-1, 0.3, 0.45], front: [0.5, 0.3, 1], back: [0.8, 0.35, 0.9] }[s.dir];
    const d = s.size * 3.4 * Math.max(1, 1.25 / this.cam.aspect);
    this.ctl.minDistance = Math.min(this.ctl.minDistance, d * 0.4);
    this.cam.near = Math.min(this.cam.near, d * 0.05);
    this.cam.updateProjectionMatrix();
    this.ctl.target.copy(s.at);
    this.cam.position.set(from[0], from[1], from[2]).normalize().multiplyScalar(d).add(s.at);
    this.ctl.update();
    this.dirty = 2;
  }

  /**
   * Where something is in the picture (0…1 from its left and top), for a label: a weapon mount (its id), a free place for
   * one, or a point of the model's box (-1…1 from its middle: left, up, forward). Null: not there, or behind the camera.
   */
  where(what: string | MountPlace | Point): { x: number; y: number } | null {
    const v = typeof what === 'string' ? this.mounts?.spot(what)?.at : Array.isArray(what) ? new Vector3(...what).multiply(this.half).add(this.mid) : this.mounts?.at(what);
    if (!v) return null;
    v.project(this.cam);
    return v.z < 1 ? { x: (v.x + 1) / 2, y: (1 - v.y) / 2 } : null;
  }

  sit(label: string): void {
    const s = this.info.seats.find((x) => x.label === label);
    if (!s) return;
    this.changed({ seat: label });
    this.ground.visible = true;
    this.turn(false);
    Object.assign(this.ctl, { minDistance: 0.01, maxDistance: 0.01, enablePan: false, enableZoom: false, rotateSpeed: -0.45, minPolarAngle: 0.5, maxPolarAngle: 2.7 });
    Object.assign(this.cam, { near: 0.03, far: 150, fov: this.seatFov() });
    this.cam.updateProjectionMatrix();
    const eye = new Vector3(...s.eye);
    this.cam.position.copy(eye);
    this.ctl.target.copy(eye).add(new Vector3(...s.at).sub(eye).setLength(0.01));
    this.ctl.update();
    this.ambience();
  }

  /** Moving part on / off; the ones it would run into go back first. */
  act(id: string): void {
    const c = this.clips[id];
    if (!c) return;
    c.on = !c.on;
    if (c.on) for (const o of this.clashes(id)) o.on = false;
    this.changed({ on: Object.fromEntries(Object.entries(this.clips).map(([k, x]) => [k, x.on])) });
  }

  engines(on: boolean): void {
    this.changed({ engines: on });
  }

  drive(on: boolean): void {
    this.changed({ driving: on });
  }

  /** Turret, sensor head… in degrees. */
  aim(deg: number): void {
    this.goal = (deg * Math.PI) / 180;
    this.dirty = 2;
  }

  // ---- drawing ----

  private seatFov(): number {
    return Math.min(92, Math.max(66, (2 * Math.atan(Math.tan(0.68) / this.cam.aspect) * 180) / Math.PI));
  }

  private clashes(id: string): Clip[] {
    return this.info.clash.filter((p) => p.includes(id)).map((p) => this.clips[p[0] === id ? p[1] : p[0]]).filter(Boolean);
  }

  /** Light and background, outside or in a seat. */
  private ambience(): void {
    const seat = !!this.state.seat;
    const { water } = this.info;
    const deep = water !== null && water < 0.05;
    for (const { light, power } of this.bulbs) light.intensity = seat ? power * 0.32 : 0;
    this.scene.environmentIntensity = seat ? 0.5 : 0.75;
    this.city.visible = seat && !deep;
    const bg = seat && !deep ? '#1b2230' : BG;
    (this.scene.background as Color).set(bg);
    const fog = this.scene.fog as Fog;
    fog.color.set(bg);
    fog.near = seat ? (deep ? 3 : 16) : this.size * 2.4;
    fog.far = seat ? (deep ? 22 : 95) : this.size * 6;
    for (const [m, a] of this.glass) m.opacity = seat ? Math.min(0.12, a) : a;
  }

  private fit(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.cam.aspect = w / h;
    if (this.state.seat) this.cam.fov = this.seatFov();
    this.cam.updateProjectionMatrix();
    this.dirty = 2;
  }

  private readonly grabbed = (): void => {
    if (this.state.turning) this.turn(false);
  };
  private readonly lost = (): void => {
    if (!this.dead) this.onLost();
  };

  /** Folded airbags (scaled to nothing) are not drawn. */
  private airbags(): void {
    for (const [name, o] of this.nodes) if (name.startsWith('airbag_')) o.visible = o.scale.y > 0.01;
  }

  /** Moves what moves; true when something did. */
  private step(dt: number): boolean {
    let moved = false;
    if (this.state.driving) {
      moved = true;
      this.road += dt;
      for (const w of this.wheels) w.node.rotateZ(dt * 5 * w.dir);
      if (this.grid) this.grid.position.z = -((this.road * 2.9) % this.cell);
      for (const b of this.city.children) {
        b.position.z -= dt * 11;
        if (b.position.z < -88) b.position.z += 176;
      }
    }
    const aim = this.info.aim;
    const A = aim && this.nodes.get(aim.node);
    if (A && this.aimed) A.rotateY(-this.aimed);
    let play = false;
    for (const [id, c] of Object.entries(this.clips)) {
      if (c.on && !this.still && this.clashes(id).some((o) => o.k > 0)) continue;
      const k = this.still ? Number(c.on) * c.max : MathUtils.clamp(c.k + (c.on ? dt : -dt) / c.duration, 0, c.max);
      if (k === c.k) continue;
      play = true;
      c.k = k;
      c.action.time = k * c.duration * 0.9999;
    }
    // (While a part is aimed the poses are set again each time: the aim is added on top of them.)
    if (play || A) this.mixer!.update(0);
    if (A && aim) {
      const clip = aim.clip ? this.clips[aim.clip] : null;
      const goal = clip && !clip.on ? 0 : this.goal;
      const was = this.aimed;
      this.aimed = clip && clip.k < 1 ? 0 : this.still ? goal : MathUtils.damp(was, goal, 6, dt);
      if (Math.abs(this.aimed - goal) < 1e-4) this.aimed = goal;
      if (this.aimed) A.rotateY(this.aimed);
      if (this.aimed !== was) moved = true;
    }
    for (const s of this.spinners) {
      s.v = MathUtils.damp(s.v, this.state.engines ? s.rate : 0, 1.5, dt);
      if (Math.abs(s.v) < 0.001) continue;
      s.node[`rotate${s.axis}`](s.v * dt * Math.PI * 2);
      moved = true;
    }
    if (this.mounts?.step(dt, (this.clips.gear?.k ?? 0) > 0.98, this.still)) moved = true;
    if (play) this.airbags();
    return moved || play;
  }

  // A frame is drawn only when something changed: an open window costs nothing while nobody touches it.
  private readonly frame = (): void => {
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    const moved = this.step(dt);
    const looked = this.ctl.update();
    if (!moved && !looked && !this.dirty) return;
    this.dirty = moved || looked ? 1 : this.dirty - 1;
    this.renderer.render(this.scene, this.cam);
    this.onDraw();
  };

  /** Free everything, graphics memory included. */
  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.ctl.dispose();
    this.mixer?.stopAllAction();
    if (this.model) this.mixer?.uncacheRoot(this.model);
    this.stop.abort();
    this.mounts?.dispose();
    this.mounts = null;
    free(this.scene);
    for (const p of this.libs.values()) p.then(free, () => {});
    this.libs.clear();
    this.scene.clear();
    this.env.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.lost);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.nodes.clear();
    this.materials.clear();
    this.factory.clear();
    this.glass.clear();
    this.model = null;
    this.mixer = null;
  }
}

function inside(o: Object3D, is: (name: string) => boolean): boolean {
  for (let p = o.parent; p; p = p.parent) if (is(p.name)) return true;
  return false;
}
function visible(o: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
/** Geometry, materials and textures of everything under it. */
function free(root: Object3D): void {
  const textures = new Set<Texture>();
  root.traverse((o) => {
    const x = o as Mesh & DirectionalLight;
    x.geometry?.dispose();
    if ((x as DirectionalLight).isDirectionalLight) x.dispose();
    for (const m of [x.material].flat().filter(Boolean) as Material[]) {
      for (const v of Object.values(m)) if (v instanceof Texture) textures.add(v);
      m.dispose();
    }
  });
  for (const tx of textures) {
    tx.dispose();
    (tx.image as { close?: () => void } | null)?.close?.(); // ImageBitmap
  }
}
