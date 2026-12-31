// The weapon mounts on a 3D model (scene.ts owns one). The parts are downloaded the first time a vehicle needs them; where
// they go comes from the pack (shared/mount-places.ts). One model per kind of mount: the gun shown is not the exact weapon.
import { Group, MathUtils, Matrix4, Raycaster, Vector3, Vector4 } from 'three';
import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { hiddenGuns, OWN_PART } from '../../../shared/mount-places.ts';
import type { MountFit, MountPart, MountPlace, PlaceDir, Placed } from '../../../shared/mount-places.ts';
import { aimGun, HATCH, pieces, type GunSpot } from './mount-layout.ts';

/** A mount to show. */
export interface ShownMount {
  id: string;
  at: Placed;
  /** A weapon is on it. */
  armed: boolean;
}
interface Gun extends GunSpot {
  yaw: Object3D;
  pitch: Object3D | undefined;
  /** Where it points, and where it is going (degrees). */
  now: { yaw: number; pitch: number };
  goal: { yaw: number; pitch: number };
}
/** What the mounts need from the scene. */
export interface MountHost {
  scene: Object3D;
  nodes: ReadonlyMap<string, Object3D>;
  /** 1 unit of the model, in metres. */
  scale: number;
  /** A part's model, ready to be cloned. */
  load: (part: string) => Promise<Object3D>;
  isPaint: (m: Material) => boolean;
}

const UP = new Vector3(0, 1, 0);
const RAD = Math.PI / 180;
const key = (p: MountPlace, part: string) => `${p.id}/${part}`;
/** Openings in the bodywork under the hatches: middle and half sizes (x, z), and the height below which nothing is cut. */
const NO_HOLE = [new Vector4(), new Vector4()];

export class MountView {
  /** Something hangs under the vehicle. */
  below = false;
  /** Moving parts that stop early because of what stands on them. */
  stops: Record<string, number> = {};
  private readonly host: MountHost;
  private readonly rest = new Map<string, Matrix4>();
  private readonly holes = { value: NO_HOLE.map((v) => v.clone()) };
  private readonly holeY = { value: [0, 0] };
  private cut = false;
  /** By mount. */
  private shown = new Map<string, { group: Group; dir: PlaceDir; size: number }>();
  private guns: Gun[] = [];
  private trims: Array<{ own: MeshStandardMaterial; roof: MeshStandardMaterial }> = [];
  private others = new Set<string>();
  private job = 0;
  private want = { yaw: 0, pitch: 0 };
  private wheelsUp = false;

  /** Call it while every moving part is at rest: the positions of the pack are for that pose. */
  constructor(host: MountHost, places: MountPlace[]) {
    this.host = host;
    host.scene.updateMatrixWorld(true);
    for (const { node } of places) {
      const n = node && host.nodes.get(node);
      if (n) this.rest.set(node, n.matrixWorld.clone().invert());
    }
  }

  /** Show these mounts instead of those there. False when a later call overtook this one. */
  async show(list: ShownMount[], places: MountPlace[], parts: Record<string, MountPart>): Promise<boolean> {
    const job = ++this.job;
    const todo = list.flatMap(({ id, at, armed }) => {
      const fit = at.place?.fits[at.part];
      const part = parts[at.part];
      return !at.built && at.part !== OWN_PART && fit && part ? [{ id, place: at.place, partId: at.part, part, fit, armed }] : [];
    });
    const made = await Promise.all(todo.map((x) => this.build(x.partId, x.part, x.place, x.fit)));
    if (job !== this.job) {
      for (const m of made) this.free(m.group);
      return false;
    }
    this.clear();
    for (const [name, hidden] of hiddenGuns(places, list.map((m) => m.at))) {
      const n = this.host.nodes.get(name);
      if (n) n.visible = !hidden;
    }
    this.others = new Set(todo.map((x) => key(x.place, x.partId)));
    let hole = 0;
    todo.forEach(({ id, place, part, fit, armed }, i) => {
      const { group, yaw } = made[i];
      this.attach(group, place);
      this.shown.set(id, { group, dir: place.dir, size: Math.hypot(...(part.gun?.muzzle ?? [0, 0, 0.6])) });
      if (place.dir === 'down') this.below = true;
      for (const [clip, k] of Object.entries(fit.stops ?? {})) this.stops[clip] = Math.min(k, this.stops[clip] ?? 1);
      if (yaw) {
        const weapon = yaw.getObjectByName('gun');
        if (weapon) weapon.visible = armed;
        this.guns.push({ part, fit, down: place.dir === 'down', yaw, pitch: yaw.getObjectByName('pitch'), now: { yaw: 0, pitch: 0 }, goal: { yaw: 0, pitch: 0 } });
      }
      if (fit.gunner?.kind === 'hatch' && hole < 2) {
        const [x, y, z] = fit.pos, half = (HATCH.open + 0.03) / this.host.scale;
        this.holes.value[hole].set(x / this.host.scale, z / this.host.scale, half, half);
        this.holeY.value[hole++] = (y - 0.25) / this.host.scale;
        this.trim(group, fit);
      }
    });
    if (hole) this.cutRoof();
    this.goals();
    for (const g of this.guns) this.point(g, g.goal);
    return true;
  }

  /** Point every gun there, or as near as it can without hitting its own vehicle. */
  aim(yaw: number, pitch: number): void {
    this.want = { yaw, pitch };
    this.goals();
  }

  /** Guns on their way; `jump`: at once. True when one moved. */
  step(dt: number, wheelsUp: boolean, jump: boolean): boolean {
    if (wheelsUp !== this.wheelsUp) {
      this.wheelsUp = wheelsUp;
      this.goals();
    }
    let moved = false;
    for (const g of this.guns) {
      if (g.now.yaw === g.goal.yaw && g.now.pitch === g.goal.pitch) continue;
      const to = (a: number, b: number) => (jump || Math.abs(a - b) < 0.05 ? b : MathUtils.damp(a, b, 8, dt));
      this.point(g, { yaw: to(g.now.yaw, g.goal.yaw), pitch: to(g.now.pitch, g.goal.pitch) });
      moved = true;
    }
    return moved;
  }

  /** The hatches keep the colour of the roof around them. */
  repaint(): void {
    for (const { own, roof } of this.trims) own.color.copy(roof.color);
  }

  /** Where to look to see a mount: the middle of its gun, the side it is on, and its length (all in the model's units). */
  spot(id: string): { at: Vector3; dir: PlaceDir; size: number } | null {
    const s = this.shown.get(id);
    if (!s) return null;
    s.group.updateWorldMatrix(true, true);
    const o = s.group.getObjectByName('pitch') ?? s.group.children[0];
    return { at: o.getWorldPosition(new Vector3()), dir: s.dir, size: s.size / this.host.scale };
  }

  /** Where a free place is (the model's units, while its moving parts are at rest). */
  at(place: MountPlace): Vector3 | null {
    const pos = Object.values(place.fits)[0]?.pos;
    if (!pos) return null;
    const v = new Vector3(...pos).divideScalar(this.host.scale);
    return place.dir === 'down' ? new Vector3(-v.x, -v.y, v.z) : v; // (see build: hung upside down)
  }

  /** The window closes: nothing still on its way is added. */
  dispose(): void {
    this.job++;
    this.clear();
  }

  private clear(): void {
    for (const { group } of this.shown.values()) this.free(group);
    this.shown.clear();
    this.guns = [];
    this.trims = [];
    this.stops = {};
    this.below = false;
    this.holes.value.forEach((v) => v.set(0, 0, 0, 0));
  }

  // ---- building ----

  /** Geometry and materials belong to the parts, shared by every copy: only the repainted ones are this group's own. */
  private free(g: Group): void {
    g.removeFromParent();
    g.traverse((o) => {
      const m = (o as Mesh).material as Material | undefined;
      if (m?.userData.trim) m.dispose();
    });
  }

  private async build(partId: string, part: MountPart, place: MountPlace, fit: MountFit): Promise<{ group: Group; yaw: Object3D | null }> {
    const list = pieces(partId, part, place, fit);
    const libs = new Map(await Promise.all([...new Set([...list.map((x) => x.lib), ...(fit.feet.length ? ['foot'] : [])])].map(async (id) => [id, await this.host.load(id)] as const)));
    const group = new Group();
    const base = new Group();
    base.position.set(...fit.pos);
    group.add(base);
    // Hung upside down: the same part, half a turn about the length of the vehicle.
    if (place.dir === 'down') group.rotation.z = Math.PI;
    let yaw: Object3D | null = null;
    for (const x of list) {
      const o = piece(libs.get(x.lib)!, x.piece);
      o.position.set(...x.pos);
      if (x.turn) o.rotation.y = x.turn * Math.PI;
      if (x.lid) {
        o.rotation.order = 'YXZ';
        o.rotation.z = -HATCH.lid * RAD;
      }
      if (x.to) stretch(o, new Vector3(...x.to));
      if (x.roof) o.userData.roof = true;
      if (x.gun) yaw = o;
      base.add(o);
    }
    if (fit.skirt && fit.gunner?.kind === 'hatch') {
      // Curved roof: a plain raised edge closes the gap below the frame.
      const o = piece(libs.get('gunner-hatch')!, 'hatch_frame');
      o.scale.set(1.004, (fit.skirt + 0.04) / HATCH.frame, 1.004);
      o.position.y = -fit.skirt;
      o.userData.roof = true;
      base.add(o);
    }
    for (const f of fit.feet) group.add(foot(libs.get('foot')!, f, part.foot));
    return { group, yaw };
  }

  /** On its place, riding on the moving piece it stands on. */
  private attach(g: Group, place: MountPlace): void {
    const on = place.node ? this.host.nodes.get(place.node) : undefined;
    const rest = on && this.rest.get(place.node!);
    g.scale.setScalar(1 / this.host.scale);
    if (!on || !rest) {
      this.host.scene.add(g);
      return;
    }
    g.updateMatrix();
    g.matrix.premultiply(rest).decompose(g.position, g.quaternion, g.scale);
    on.add(g);
  }

  /** Give the hatch the paint of the roof it is on. */
  private trim(group: Group, fit: MountFit): void {
    const s = this.host.scale, r = HATCH.half + 0.05, ray = new Raycaster(), votes = new Map<MeshStandardMaterial, number>();
    const mine = new Set<Object3D>();
    for (const { group: g } of this.shown.values()) g.traverse((o) => mine.add(o));
    this.host.scene.updateMatrixWorld(true);
    for (const [x, z] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r]]) {
      ray.set(new Vector3((fit.pos[0] + x) / s, (fit.pos[1] + 0.3) / s, (fit.pos[2] + z) / s), new Vector3(0, -1, 0));
      const hit = ray.intersectObject(this.host.scene, true).find((h) => h.object.visible && !mine.has(h.object) && this.host.isPaint((h.object as Mesh).material as Material));
      const m = (hit?.object as Mesh | undefined)?.material as MeshStandardMaterial | undefined;
      if (m) votes.set(m, (votes.get(m) ?? 0) + 1);
    }
    const roof = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!roof) return;
    const made = new Map<Material, MeshStandardMaterial>();
    group.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || !up(o, (p) => p.userData.roof === true) || !this.host.isPaint(mesh.material as Material)) return;
      const from = mesh.material as MeshStandardMaterial;
      let own = made.get(from);
      if (!own) {
        made.set(from, (own = from.clone()));
        own.userData.trim = true;
        this.trims.push({ own, roof });
      }
      mesh.material = own;
    });
    this.repaint();
  }

  /** The vehicle's own metal is left out inside a hatch's frame, so no model needs a hole. */
  private cutRoof(): void {
    if (this.cut) return;
    this.cut = true;
    const mine = new Set<Object3D>();
    for (const { group: g } of this.shown.values()) g.traverse((o) => mine.add(o));
    const done = new Set<Material>();
    this.host.scene.traverse((o) => {
      if (!(o as Mesh).isMesh || mine.has(o)) return;
      for (const m of [(o as Mesh).material].flat() as Material[]) {
        if (done.has(m)) continue;
        done.add(m);
        m.onBeforeCompile = (s) => {
          s.uniforms.hole = this.holes;
          s.uniforms.holeY = this.holeY;
          s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.)).xyz;');
          s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; uniform vec4 hole[2]; uniform float holeY[2];')
            .replace('void main() {', 'void main() { for (int i = 0; i < 2; i++) if (hole[i].z > 0. && vAt.y > holeY[i] && abs(vAt.x - hole[i].x) < hole[i].z && abs(vAt.z - hole[i].y) < hole[i].w) discard;');
        };
        m.needsUpdate = true;
      }
    });
  }

  // ---- aiming ----

  private goals(): void {
    for (const g of this.guns) g.goal = aimGun(g, this.want.yaw, this.want.pitch, this.others, this.wheelsUp);
  }

  private point(g: Gun, to: { yaw: number; pitch: number }): void {
    const k = g.down ? -1 : 1;
    g.now = to;
    g.yaw.rotation.y = to.yaw * k * RAD;
    if (g.pitch) g.pitch.rotation.z = to.pitch * k * RAD;
  }
}

/** A piece of a part file, in vehicle axes: its own turn is inside, its place in the file (laid out side by side) dropped. */
function piece(lib: Object3D, name: string): Object3D {
  const root = lib.children[0] ?? lib;
  const from = root.getObjectByName(name);
  const o = new Group();
  if (!from) return o;
  const c = from.clone(true);
  c.position.set(0, 0, 0);
  c.quaternion.premultiply(root.quaternion);
  o.add(c);
  return o;
}
function stretch(o: Object3D, to: Vector3): void {
  const d = to.clone().sub(o.position);
  o.scale.y = d.length();
  o.quaternion.setFromUnitVectors(UP, d.normalize());
}
function foot(lib: Object3D, f: MountFit['feet'][number], k: number): Group {
  const g = new Group();
  const a = new Vector3(...f.from), b = new Vector3(...f.to), n = new Vector3(...f.n).normalize();
  const up = a.clone().sub(b);
  const gap = up.length();
  const pad = piece(lib, 'foot_pad');
  pad.scale.setScalar(k);
  pad.position.copy(b).addScaledVector(n, 0.004 * k);
  pad.quaternion.setFromUnitVectors(UP, n);
  const leg = piece(lib, 'foot_leg');
  leg.scale.setScalar(k);
  leg.position.copy(b).addScaledVector(n, 0.015 * k);
  stretch(leg, a);
  g.add(pad, leg);
  if (gap > 0.06 * k) {
    const cap = piece(lib, 'foot_top');
    cap.scale.setScalar(k);
    cap.position.copy(a);
    cap.quaternion.setFromUnitVectors(UP, up.normalize());
    g.add(cap);
  }
  return g;
}
function up(o: Object3D, is: (p: Object3D) => boolean): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (is(p)) return true;
  return false;
}
