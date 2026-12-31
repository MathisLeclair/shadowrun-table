// The Garage tab of the shop (docs/modules/garage.md): the books it can use, the systems of a vehicle, and what the
// catalog does not say about a part: what it does in a few words, and how hard it is to fit. Pure data and rules.
import { MOUNTS, mountOptionsOf } from './mounts.ts';
import type { MountSize, VehicleBook, VehicleMount } from './types.ts';

/** Marks a dictionary key for the i18n checker (rendered with t() by the client). */
const tk = (s: string): string => s;

/** The books a table can switch on for its vehicles; the core rules always are. */
export const VEHICLE_BOOKS: VehicleBook[] = ['R5', 'RG', 'SS'];
export const BOOK_NAMES: Record<VehicleBook | 'SR5', string> = { SR5: 'Shadowrun 5', R5: 'Rigger 5.0', RG: 'Run & Gun', SS: 'Stolen Souls' };
export const BOOK_ADDS: Record<VehicleBook, string> = {
  R5: tk('Seven systems with their own slots, and more kinds of weapon mounts'),
  RG: tk('More weapons for the mounts'),
  SS: tk('Smuggling compartments, sirens, light bars and fake plates'),
};

/** The systems of a vehicle: a slot pool each (Rigger 5.0 p. 151), but for the last two. */
export type SystemId = 'Weapons' | 'Powertrain' | 'Protection' | 'Body' | 'Electromagnetic' | 'Cosmetic' | 'Gear';
export const SYSTEMS: Array<{ id: SystemId; label: string }> = [
  { id: 'Weapons', label: tk('Weapons') }, { id: 'Powertrain', label: tk('Power train') }, { id: 'Protection', label: tk('Protection') },
  { id: 'Body', label: tk('vehicle::Body') }, { id: 'Electromagnetic', label: tk('Electromagnetic') }, { id: 'Cosmetic', label: tk('Cosmetic') },
  { id: 'Gear', label: tk('Tires, plates and gear') },
];
/** The system a part belongs to, from its catalog category. */
export const systemOf = (category: string | null | undefined): SystemId => SYSTEMS.find((s) => s.id === category)?.id || 'Gear';

export type Tools = 'Kit' | 'Shop' | 'Facility';
export const TOOL_LABELS: Record<Tools, string> = { Kit: tk('a tool kit'), Shop: tk('a shop'), Facility: tk('a facility') };
const TOOL_RANK: Tools[] = ['Kit', 'Shop', 'Facility'];
export const bestTools = (list: Tools[]): Tools => TOOL_RANK[Math.max(0, ...list.map((x) => TOOL_RANK.indexOf(x)))];

/** Where a part shows on the plan of a vehicle. */
export type Zone = 'engine' | 'wheels' | 'side' | 'cab' | 'rear' | 'roof' | 'front';
export const ZONE_LABELS: Record<Zone, string> = {
  engine: tk('zone::Engine'), wheels: tk('zone::Wheels'), side: tk('zone::Bodywork'), cab: tk('zone::Cab'), rear: tk('zone::Rear'), roof: tk('zone::Electronics'), front: tk('zone::Front'),
};

/**
 * A part: `what` it does (a UI key, or one per rating; {r} = the rating), the hits of the Extended Test to fit it and the
 * tools it takes at each rating (Rigger 5.0 p. 154-171), where it shows.
 */
export interface PartInfo {
  what?: string | string[];
  hits?: number[] | ((rating: number) => number);
  tools?: Tools[];
  zone: Zone;
}
const at = <T>(list: T[], rating: number): T => list[Math.min(Math.max(1, rating), list.length) - 1];
const per = (n: number) => (r: number): number => r * n;
const K: Tools[] = ['Kit'];
const S: Tools[] = ['Shop'];
const F: Tools[] = ['Facility'];

/** By English catalog name (the ids are Chummer's; the names are stable too, and can be read). */
export const PARTS: Record<string, PartInfo> = {
  // Power train
  'Handling Enhancement': { what: tk('Handling +{r}, on and off road.'), hits: [8, 16, 24], tools: ['Shop', 'Facility', 'Facility'], zone: 'wheels' },
  'Speed Enhancement': { what: tk('Speed +{r}.'), hits: [8, 16, 24], tools: ['Shop', 'Facility', 'Facility'], zone: 'engine' },
  'Acceleration Enhancement': { what: tk('Acceleration +{r}.'), hits: [12, 24], tools: ['Shop', 'Facility'], zone: 'engine' },
  'Rigger Cocoon': { what: tk('Armored shell for a rigger who has jumped in: +6 dice against crash damage.'), hits: [6], tools: K, zone: 'cab' },
  'Manual Control Override': { what: tk('A physical switch by the driver cuts off AR and VR control.'), hits: [4], tools: S, zone: 'cab' },
  'Off-Road Suspension': { what: tk('Handling +1 off road, −1 on road.'), hits: [8], tools: S, zone: 'wheels' },
  'Gecko Tips': { what: tk('Sticks to walls and steep slopes.'), hits: [16], tools: S, zone: 'wheels' },
  'Secondary Propulsion (Amphibious, Surface)': { what: tk('Floats and moves on water. Anyone can see the change.'), hits: [10], tools: S, zone: 'side' },
  'Secondary Propulsion (Tracked)': { what: tk('Drops tracks for rough ground, and can turn on the spot.'), hits: [14], tools: S, zone: 'wheels' },
  // Protection
  'Armor (Standard)': { what: tk('Armor +{r}. Everyone can see the plates.'), hits: per(2), tools: S, zone: 'side' },
  'Armor (Concealed)': { what: tk('Armor +{r}. Takes a trained eye to notice.'), hits: per(3), tools: S, zone: 'side' },
  'Passenger Protection System': { what: tk('+{r} dice for everyone aboard against crashes and rams.'), hits: per(4), tools: S, zone: 'cab' },
  'Personal Armor': { what: tk('+{r} armor for people aboard shot at from outside.'), hits: per(2), tools: S, zone: 'cab' },
  'Anti-Theft System': {
    what: [tk('Alarm that warns the owner.'), tk('Alarm, and the owner can lock it down from afar.'), tk('Alarm, lockdown, and a shock or gas.'), tk('All of that, and a self-destruct.')],
    hits: [4, 8, 12, 16], tools: ['Kit', 'Kit', 'Shop', 'Shop'], zone: 'cab',
  },
  'Special Armor Modification (Fire)': { what: tk('Armor counts {r} higher against fire.'), hits: [12], tools: S, zone: 'side' },
  'Special Armor Modification (Chemical)': { what: tk('Armor counts {r} higher against acids and chemicals.'), hits: [12], tools: S, zone: 'side' },
  'Special Armor Modification (Insulation)': { what: tk('Armor counts {r} higher against cold.'), hits: [12], tools: S, zone: 'side' },
  'Special Armor Modification (Nonconductivity)': { what: tk('Armor counts {r} higher against electricity.'), hits: [12], tools: S, zone: 'side' },
  'Special Armor Modification (Radiation)': { what: tk('Armor counts {r} higher against radiation.'), hits: [12], tools: S, zone: 'side' },
  'Special Armor Modification (Universal Mirror Material)': { what: tk('Armor counts {r} higher against lasers.'), hits: [12], tools: S, zone: 'side' },
  // Weapons
  'Ram Plate': { what: tk('Rams hit as if you were one speed band faster.'), tools: S, zone: 'front' },
  'Gun Port': { what: tk('One passenger can shoot out from behind the vehicle’s armor.'), hits: [4], tools: K, zone: 'side' },
  'Smoke Projector': { what: tk('Leaves a smoke screen behind you.'), hits: [8], tools: S, zone: 'rear' },
  'Smoke Projector (Thermal)': { what: tk('A smoke screen that blinds thermographic vision too.'), hits: [8], tools: S, zone: 'rear' },
  'Oil Slick Sprayer': { what: tk('Close pursuers must pass a test or crash. 6 charges.'), hits: [8], tools: S, zone: 'rear' },
  'Road Strip Ejector': { what: tk('Drops a road strip in front of whoever follows you.'), zone: 'rear' },
  'Missile Defense System': { what: tk('Shoots down incoming missiles: +2 dice on defense per gun.'), hits: [16], tools: F, zone: 'roof' },
  'Ammo Bin': { what: tk('250 more rounds for one mount.'), hits: [4], tools: S, zone: 'rear' },
  ...Object.fromEntries(['Micro', 'Mini', 'Small', 'Medium', 'Large'].flatMap((size, i) => [
    [`Standard Drone Rack (${size})`, { what: tk('Launches a drone of that size. Putting it back is done by hand.'), ...(i ? { hits: [[8, 10, 12, 16][i - 1]], tools: i === 1 ? K : S } : {}), zone: 'roof' }],
    [`Landing Drone Rack (${size})`, { what: tk('A drone of that size takes off and lands again while you drive.'), ...(i ? { hits: [[10, 12, 14, 20][i - 1]], tools: i < 3 ? S : F } : {}), zone: 'roof' }],
  ] as Array<[string, PartInfo]>)),
  // Body
  'Smuggling Compartment': { what: tk('Hidden storage: −6 dice for anyone searching.'), hits: [16], tools: F, zone: 'rear' },
  'Smuggling Compartment Shielding': { what: tk('The hidden storage also fools one kind of scanner.'), zone: 'rear' },
  'Valkyrie Module': { what: tk('Medical bed that stabilizes a patient, like a rating 6 medkit.'), hits: [6], tools: S, zone: 'rear' },
  'Workshop': { what: tk('Counts as a shop for one kind of work, on wheels.'), hits: [20], tools: F, zone: 'rear' },
  'Life Support': { what: [tk('Sealed against air and water, with filtered air.'), tk('Sealed, with its own air supply.')], hits: [10, 20], tools: S, zone: 'cab' },
  'Increased Seating': { what: tk('Room for up to half as many people again.'), hits: [6], tools: S, zone: 'rear' },
  'Mechanical Arm (Basic)': { what: tk('Grabs and carries, loads drones.'), zone: 'side' },
  'Mechanical Arm (Articulated)': { what: tk('Uses tools, loads drones, and can throw a punch.'), hits: [16], tools: F, zone: 'side' },
  'Winch (Basic)': { what: tk('100 m of cable, pulls up to 10 tons.'), hits: [8], tools: S, zone: 'front' },
  'Nanomaintenance System': { what: tk('Nanites patch the vehicle up over time.'), hits: per(4), tools: S, zone: 'side' },
  // Electromagnetic
  'Sensor Enhancement': { what: tk('Sensor becomes {r}.'), hits: (r) => r * (r > 3 ? 4 : 3), tools: S, zone: 'roof' },
  'Pilot Enhancement': { what: tk('Pilot becomes {r}.'), hits: (r) => r * (r > 3 ? 4 : 3), tools: K, zone: 'roof' },
  'Signature Masking': { what: tk('−{r} dice to find it or lock on to it with sensors.'), hits: per(6), tools: F, zone: 'side' },
  'ECM': { what: tk('Jams the area around you, rating {r}.'), hits: [20], tools: S, zone: 'roof' },
  'GridLink Override': { what: tk('Traffic control sees a well-behaved car. You drive as you like.'), hits: [8], tools: K, zone: 'roof' },
  'Electromagnetic Shielding': { what: tk('No wireless signal in or out.'), hits: [20], tools: F, zone: 'side' },
  'Retrans Unit': { what: tk('Relays your network, so distance noise is counted from the vehicle.'), hits: [4], tools: K, zone: 'roof' },
  'Touch Sensors': { what: tk('Jumped in: +2 dice to perceive and Handling +1, but damage hurts more.'), hits: [16], tools: S, zone: 'side' },
  'SunCell': { what: tk('Recharges from sunlight.'), hits: [16], tools: S, zone: 'roof' },
  // Cosmetic and controls
  'Rigger Interface': { what: tk('Lets a rigger jump in.'), hits: [8], tools: K, zone: 'cab' },
  'Manual Operation': { what: tk('Someone aboard can fire one mount by hand.'), zone: 'cab' },
  'Searchlight': { what: tk('A beam you can point.'), hits: [4], tools: K, zone: 'front' },
  'Amenities (Middle)': { what: tk('Fabric seats and AR entertainment.'), hits: [6], tools: S, zone: 'cab' },
  'Amenities (High)': { what: tk('Fine materials and cold drinks.'), hits: [10], tools: S, zone: 'cab' },
  'Amenities (Luxury)': { what: tk('Massage seats and a stocked bar.'), hits: [20], tools: S, zone: 'cab' },
  'Metahuman Adjustment': { what: tk('Seats fitted to an ork, elf, dwarf or troll: {r}.'), hits: [4], tools: K, zone: 'cab' },
  'Interior Cameras': { what: tk('See everything that happens inside.'), hits: [6], tools: K, zone: 'cab' },
  'Vehicle Tag Eraser': { what: tk('Wipes tags stuck to the vehicle.'), hits: [8], tools: S, zone: 'side' },
  'Yerzed Out': { what: tk('+{r} dice to impress people who care, and easier to recognize.'), hits: per(4), tools: S, zone: 'side' },
  // Tires, plates and gear
  'Racing Tires': { what: tk('Handling +1 on road, −1 off road.'), tools: K, zone: 'wheels' },
  'Off-Road Tires': { what: tk('Handling +1 off road, −1 on road. Also run flat.'), tools: K, zone: 'wheels' },
  'Run-Flat Tires': { what: tk('Keep rolling after a puncture.'), tools: K, zone: 'wheels' },
  'Morphing License Plate': { what: tk('Copies any plate in use today.'), tools: K, zone: 'rear' },
  'Spoof Chips': { what: tk('Broadcasts a new vehicle ID when you ask.'), tools: K, zone: 'cab' },
  'Siren': { what: tk('Sounds like the real emergency services.'), tools: K, zone: 'engine' },
  'Emergency Light Bar': { what: tk('Blue and red lights, as if you were allowed to.'), tools: K, zone: 'roof' },
  'Smuggling Compartment (Dwarf, Human, Elf, or Ork)': { what: tk('Hides one human, elf, dwarf or ork.'), tools: S, zone: 'rear' },
  'Smuggling Compartment (Troll)': { what: tk('Hides one troll.'), tools: S, zone: 'rear' },
  // Drones (Rigger 5.0 p. 123-126)
  'Drone Arm': { what: tk('A working arm with a hand.'), zone: 'side' },
  'Drone Leg': { what: tk('A working leg.'), zone: 'wheels' },
  'Handling (Drone)': { what: tk('Handling becomes {r}.'), zone: 'engine' },
  'Speed (Drone)': { what: tk('Speed becomes {r}.'), zone: 'engine' },
  'Acceleration (Drone)': { what: tk('Acceleration becomes {r}.'), zone: 'engine' },
  'Armor (Drone)': { what: tk('Armor becomes {r}.'), zone: 'side' },
  'Sensor (Drone)': { what: tk('Sensor becomes {r}.'), zone: 'roof' },
  'Pilot Program (Drone)': { what: tk('Pilot becomes {r}.'), zone: 'roof' },
  'Gecko Grips (Drone)': { what: tk('Clings to walls and ceilings.'), zone: 'side' },
  'Amphibious (Drone)': { what: tk('Works on water.'), zone: 'side' },
  'Submersible (Drone)': { what: tk('Works under water.'), zone: 'side' },
  'Spotlight (Drone)': { what: tk('A small light.'), zone: 'front' },
};

/** What a part does at a rating: a UI key to render with { r: rating }, '' when the app has nothing to say about it. */
export function partEffect(name: string, rating: number | null | undefined): string {
  const w = PARTS[name]?.what;
  return !w ? '' : typeof w === 'string' ? w : at(w, rating || 1);
}
/**
 * Fitting it yourself: hits of the Extended Test and tools; null when the book gives no threshold for it. from: the rating
 * of the one it replaces, which comes out first (half its hits, Rigger 5.0 p. 151).
 */
export function partWork(name: string, rating: number | null | undefined, from?: number | null): { hits: number; tools: Tools } | null {
  const now = workAt(name, rating);
  const old = from ? workAt(name, from) : null;
  return now && old ? { hits: now.hits + Math.ceil(old.hits / 2), tools: bestTools([now.tools, old.tools]) } : now;
}
function workAt(name: string, rating: number | null | undefined): { hits: number; tools: Tools } | null {
  const p = PARTS[name];
  if (!p?.hits) return null;
  const r = rating || 1;
  return { hits: typeof p.hits === 'function' ? p.hits(r) : at(p.hits, r), tools: at(p.tools || S, r) };
}
/** Hits to fit each choice of a Rigger 5.0 mount (p. 162-163). */
const MOUNT_HITS: Record<string, number> = { 'r5-light': 4, 'r5-standard': 6, 'r5-heavy': 10, internal: 6, concealed: 10, flexible: 4, turret: 12, manual: 4, armored: 6 };
/** from: the mount it is made of. Only what differs is worked on, and what comes out takes half its hits (p. 151). */
export function mountWork(m: VehicleMount, from?: VehicleMount): { hits: number; tools: Tools } | null {
  if (MOUNTS[m.size].family !== 'r5') return null;
  const jobs = (x: VehicleMount | undefined): string[] => (x && MOUNTS[x.size].family === 'r5' ? [x.size, ...mountOptionsOf(x).map(({ option }) => option.id)].filter((id) => MOUNT_HITS[id]) : []);
  const [now, old] = [jobs(m), jobs(from)];
  const added = now.filter((id) => !old.includes(id)), out = old.filter((id) => !now.includes(id));
  const sum = (ids: string[]) => ids.reduce((n, id) => n + MOUNT_HITS[id], 0);
  const bins = (m.bins || 0) - (from?.bins || 0);
  const hits = sum(added) + Math.max(0, bins) * 4 + Math.ceil((sum(out) + Math.max(0, -bins) * 4) / 2);
  if (!hits) return null;
  return { hits, tools: [...added, ...out].includes('turret') ? 'Facility' : [...added, ...out].every((id) => id === 'r5-light') && !bins ? 'Kit' : 'Shop' };
}

/** Short names of the mount sizes, and what each choice means (the builder says them in one line). */
export const MOUNT_SHORT: Record<MountSize, string> = {
  standard: tk('mount::Standard'), heavy: tk('mount::Heavy'), 'r5-light': tk('mount::Light'), 'r5-standard': tk('mount::Standard'), 'r5-heavy': tk('mount::Heavy'),
  'drone-mini': tk('mount::Mini'), 'drone-small': tk('mount::Small'), 'drone-standard': tk('mount::Standard'), 'drone-large': tk('mount::Large'), 'drone-huge': tk('mount::Huge'), 'drone-heavy': tk('mount::Heavy'),
};
const MOUNT_SAYS: Record<string, string> = {
  external: tk('In plain view.'), internal: tk('Out of sight until it deploys.'), concealed: tk('Hidden even from someone searching inside.'),
  fixed: tk('Points where the vehicle points.'), flexible: tk('Covers a 90° arc.'), turret: tk('Turns all the way round.'),
  remote: tk('Fired from the console.'), manual: tk('Fired by hand, by someone at the gun.'), armored: tk('Fired by hand; the gunner gets +6 armor.'),
  visible: tk('In plain view.'), panel: tk('Behind a panel that blows off with the first shot.'), popout: tk('Pops out of the body when needed.'),
  bin: tk('Twice the ammo, of a second kind if you like.'), belt: tk('Fed by a belt of 100 rounds.'),
};
/** The mount in short sentences (UI keys). */
export function mountSays(m: VehicleMount): string[] {
  const core = MOUNTS[m.size].family === 'core';
  return [...(core ? [MOUNT_SAYS.external, MOUNT_SAYS.flexible] : []), ...mountOptionsOf(m).map(({ option }) => MOUNT_SAYS[option.id])].filter(Boolean);
}
