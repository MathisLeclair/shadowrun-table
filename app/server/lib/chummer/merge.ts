// Re-import of a .chum5 into an existing actor: 3-way merge (base = the file the actor was last synced with,
// theirs = the uploaded file, ours = the actor as it is now in the app) + a human-readable diff for the
// confirmation dialog.
// Rules: a Chummer-side change (theirs ≠ base) wins; otherwise the app value is kept. Karma, career karma and
// nuyens merge as deltas (ours + theirs − base) so rewards given in the app while the player edited the
// file in Chummer are not lost. Items are matched by `chummerGuid`; items added in the app since the last
// sync (no guid yet) are kept. Without a base (first import into an app-made actor) the file wins.
import { addHistory } from '../history.ts';
import { ITEM_LISTS, SUB_LISTS } from '../../../client/modules/sheet/sheet-data.ts';
import { ATTR_LABELS } from '../../../shared/sr5.ts';
import { formatSource } from '../../../client/i18n/format.ts';
import { nuyen as fmtNuyen, uid } from '../../../shared/util.ts';
import { MOUNTS, releaseWeapons } from '../../../shared/mounts.ts';
import type { Actor, I18nEntry, MountSize, Skill } from '../../../shared/types.ts';
import type { ParsedActor } from './parse.ts';

/**
 * An actor or list item walked field by field: the merge and the diff go over every key of whatever list or field they
 * are given (actor lists, nested lists, attributes…), so values are read and written generically.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FieldRec = Record<string, any>;

/** One changed scalar / attribute / skill of the diff. */
export interface DiffScalar {
  label: string;
  from: unknown;
  to: unknown;
}
/** diffActors() result. */
export interface ActorDiff {
  scalars: DiffScalar[];
  attributes: Array<DiffScalar & { key: string }>;
  skills: Array<{ id: string; name: string; from: string; to: string }>;
  lists: Array<{ list: string; label: string; added: string[]; removed: string[]; changed: string[] }>;
  empty: boolean;
}

const tk = (s: string): string => s; // marks French keys stored as values (tools/i18n-check.ts)

const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Top-level fields that come from Chummer. */
const TEXT_FIELDS = ['name', 'realName', 'metatype', 'metavariant', 'gender', 'age', 'player', 'concept', 'bio', 'notes'];
const NUM_FIELDS = ['streetCred', 'notoriety', 'publicAwareness'];
const DELTA_FIELDS = ['karma', 'karmaTotal', 'nuyen'];
const OBJ_FIELDS = ['initiative', 'matrix', 'vision'];
const LISTS: string[] = ITEM_LISTS.filter((l: string) => !['skills', 'skillGroups'].includes(l));

const pick3 = <T>(ours: T, theirs: T, base: T, hasBase: boolean): T => (hasBase ? (!eq(theirs, base) ? theirs : ours) : theirs);

/** Nested lists of list items (accessories, mods, lifestyle options, techniques): merged entry by entry, by chummerGuid. */
const SUB_KEYS = new Set<string>(Object.values(SUB_LISTS));

function mergeItem(o: FieldRec, t: FieldRec, b: FieldRec | undefined): FieldRec {
  const out: FieldRec = { ...o, ...t, id: o.id };
  if (b) for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) if (k !== 'id' && !SUB_KEYS.has(k)) out[k] = !eq(t[k], b[k]) ? t[k] : o[k];
  // Nested lists: a whole-array comparison would always see a change (the parses give sub-items fresh ids) and wipe
  // the entries added in the app (shop scope, Garage…). Merge them like the parent lists: by guid, app ids kept.
  for (const k of SUB_KEYS) {
    if (!Array.isArray(o[k]) && !Array.isArray(t[k])) continue;
    out[k] = mergeList(Array.isArray(o[k]) ? o[k] : [], Array.isArray(t[k]) ? t[k] : [], b ? (Array.isArray(b[k]) ? b[k] : []) : null);
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Item without its app ids (its own and its nested entries': each parse gives fresh ids). */
const withoutIds = (it: FieldRec | null | undefined): FieldRec => {
  const { id: _id, ...x }: FieldRec = it || {};
  for (const k of SUB_KEYS) if (Array.isArray(x[k])) x[k] = x[k].map((s: unknown) => (s && typeof s === 'object' ? withoutIds(s) : s));
  return x;
};
const sameItem = (a: FieldRec, b: FieldRec): boolean => eq(withoutIds(a), withoutIds(b));

/**
 * oursGuids = chummerGuids present anywhere on the app actor (all lists): an item the app keeps in another list
 * than Chummer (shop Fake SIN in gear ↔ Chummer SIN, matrix device in actor.matrix ↔ Chummer gear) is never
 * added a second time.
 */
function mergeList(ours: FieldRec[] = [], theirs: FieldRec[] = [], base: FieldRec[] | null = null, oursGuids: Set<string> | null = null): FieldRec[] {
  const byGuidO = new Map<string, FieldRec>(ours.filter((i) => i.chummerGuid).map((i) => [i.chummerGuid, i]));
  const byGuidB = base ? new Map<string, FieldRec>(base.filter((i) => i.chummerGuid).map((i) => [i.chummerGuid, i])) : new Map<string, FieldRec>();
  const theirGuids = new Set(theirs.map((i) => i.chummerGuid).filter(Boolean));
  const out: FieldRec[] = [];
  for (const t of theirs) {
    const o = t.chummerGuid && byGuidO.get(t.chummerGuid);
    if (o) {
      out.push(mergeItem(o, t, byGuidB.get(t.chummerGuid)));
      continue;
    }
    if (base && t.chummerGuid) {
      if (oursGuids?.has(t.chummerGuid)) continue; // lives in another list in the app
      // In the file the app produced, untouched in Chummer, but not in this list in the app: deleted (or kept
      // elsewhere) in the app — do not bring it back.
      const b = byGuidB.get(t.chummerGuid);
      if (b && sameItem(t, b)) continue;
    }
    out.push(t);
  }
  if (base) for (const o of ours) if (!o.chummerGuid || (!theirGuids.has(o.chummerGuid) && !byGuidB.has(o.chummerGuid))) out.push(o);
  return out;
}

function mergeSkills(ours: Skill[] = [], theirs: Skill[] = [], base: Skill[] | null = null): Skill[] {
  const O = new Map(ours.map((s) => [s.id, s]));
  const T = new Map(theirs.map((s) => [s.id, s]));
  const Bm = base ? new Map(base.map((s) => [s.id, s])) : null;
  const out: Skill[] = [];
  for (const id of new Set([...O.keys(), ...T.keys()])) {
    const o = O.get(id);
    const t = T.get(id);
    if (!Bm) {
      if (t) out.push(o ? { ...o, ...t } : t);
      continue;
    }
    const b = Bm.get(id);
    const rating = !eq(t?.rating || 0, b?.rating || 0) ? t?.rating || 0 : o?.rating || 0;
    const spec = !eq(t?.spec || '', b?.spec || '') ? t?.spec || '' : o?.spec || '';
    if (!rating) continue;
    const s = { ...(t || {}), ...(o || {}), rating } as Skill;
    if (spec) s.spec = spec;
    else delete s.spec;
    out.push(s);
  }
  return out;
}

/** Ids of an actor's vehicles and their mounts → a reference that means the same in every parse: the guid, else the app id. */
function mountRefs(a: FieldRec): Map<string, string> {
  const refs = new Map<string, string>();
  for (const v of a.vehicles || []) for (const x of [v, ...(v?.mods || [])]) if (x?.id) refs.set(x.id, x.chummerGuid || x.id);
  return refs;
}
/** Mounted weapons point at their vehicle and mount by app id, new at each parse: compared as references (mountRefs). */
function withMountRefs(a: FieldRec): FieldRec {
  if (!(a.weapons || []).some((w: FieldRec) => w?.vehicleId)) return a;
  const refs = mountRefs(a);
  const ref = (id: string) => refs.get(id) || id;
  return { ...a, weapons: a.weapons.map((w: FieldRec) => (w?.vehicleId ? { ...w, vehicleId: ref(w.vehicleId), ...(w.mountId ? { mountId: ref(w.mountId) } : {}) } : w)) };
}
/** Back to the merged actor's ids. */
function resolveMountRefs(m: FieldRec): void {
  const ids = new Map([...mountRefs(m)].map(([id, ref]) => [ref, id]));
  m.weapons = (m.weapons || []).map((w: FieldRec) => (w?.vehicleId ? { ...w, vehicleId: ids.get(w.vehicleId) || w.vehicleId, ...(w.mountId ? { mountId: ids.get(w.mountId) || w.mountId } : {}) } : w));
}
/**
 * First re-import of a character imported before mounts were read (`r5`: the Rigger 5.0 ones only): a mount or a mounted
 * weapon added by hand in the app meanwhile is the file's one (same vehicle, same size / same weapon), not a second one.
 */
function adoptMounts(current: FieldRec, theirs: FieldRec, r5: boolean): FieldRec {
  const out: FieldRec = { ...current, vehicles: [...(current.vehicles || [])], weapons: [...(current.weapons || [])] };
  for (const tv of theirs.vehicles || []) {
    const i = out.vehicles.findIndex((v: FieldRec) => v?.chummerGuid && v.chummerGuid === tv.chummerGuid);
    if (i < 0) continue;
    const mods: FieldRec[] = [...(out.vehicles[i].mods || [])];
    const missed = (tv.mods || []).filter((x: FieldRec) => x.mount && !(r5 && MOUNTS[x.mount.size as MountSize].family === 'core'));
    for (const tm of missed) {
      const k = mods.findIndex((x) => x.mount && !x.chummerGuid && x.mount.size === tm.mount.size);
      if (k >= 0 && !mods.some((x) => x.chummerGuid === tm.chummerGuid)) mods[k] = { ...mods[k], chummerGuid: tm.chummerGuid };
    }
    out.vehicles[i] = { ...out.vehicles[i], mods };
    for (const tw of (theirs.weapons || []).filter((x: FieldRec) => x.vehicleId === tv.id && missed.some((tm: FieldRec) => tm.id === x.mountId))) {
      const k = out.weapons.findIndex((w: FieldRec) => w && !w.chummerGuid && w.vehicleId === out.vehicles[i].id && (w.catalogId ? w.catalogId === tw.catalogId : w.name === tw.name));
      if (k >= 0) out.weapons[k] = { ...out.weapons[k], chummerGuid: tw.chummerGuid };
    }
  }
  return out;
}

/**
 * Merge an uploaded file (`theirs`, a freshly parsed actor with .chummer) into the current actor.
 * `base` = parse of current.chummer.xml (or null). Returns the merged actor (a new object).
 */
export function mergeActor(currentActor: Actor, theirsActor: ParsedActor, baseActor: ParsedActor | null, { now = Date.now(), fileName = '' }: { now?: number; fileName?: string } = {}): Actor {
  // Walked field by field (the field lists above name Actor keys): handled as records below.
  const theirs = withMountRefs(theirsActor as FieldRec);
  const base = baseActor && withMountRefs(baseActor as FieldRec);
  const current = withMountRefs(currentActor.chummer?.mounts === 'all' ? (currentActor as FieldRec) : adoptMounts(currentActor as FieldRec, theirsActor as FieldRec, !!currentActor.chummer?.mounts));
  const hasBase = !!base;
  const m: FieldRec = { ...current };
  for (const k of TEXT_FIELDS) {
    const v = pick3(current[k], theirs[k], base?.[k], hasBase);
    if (isEmpty(v) && !isEmpty(current[k]) && !hasBase) continue; // an empty Chummer field never erases app text
    if (isEmpty(v)) delete m[k];
    else m[k] = v;
  }
  if (!m.name) m.name = current.name;
  for (const k of NUM_FIELDS) m[k] = pick3(current[k] || 0, theirs[k] || 0, base?.[k] || 0, hasBase);
  for (const k of DELTA_FIELDS) m[k] = hasBase ? (current[k] || 0) + (theirs[k] || 0) - (base![k] || 0) : theirs[k] || 0;
  m.karmaTotal = Math.max(m.karmaTotal, m.karma);
  for (const k of OBJ_FIELDS) {
    const v = pick3(current[k], theirs[k], base?.[k], hasBase);
    if (v === undefined || v === null) delete m[k];
    else m[k] = v;
  }
  // Attributes & augmentations, key by key
  m.attributes = { ...current.attributes };
  for (const k of new Set([...Object.keys(current.attributes || {}), ...Object.keys(theirs.attributes || {})])) {
    const v = pick3(current.attributes?.[k], theirs.attributes?.[k], base?.attributes?.[k], hasBase);
    if (v === undefined || v === null) delete m.attributes[k];
    else m.attributes[k] = v;
  }
  const aug: FieldRec = {};
  for (const k of new Set([...Object.keys(current.augmented || {}), ...Object.keys(theirs.augmented || {})])) {
    const v = pick3(current.augmented?.[k], theirs.augmented?.[k], base?.augmented?.[k], hasBase);
    if (v) aug[k] = v;
  }
  if (Object.keys(aug).length) m.augmented = aug;
  else delete m.augmented;
  m.condition = {};
  for (const k of ['physical', 'stun', 'overflow']) m.condition[k] = pick3(current.condition?.[k] || 0, theirs.condition?.[k] || 0, base?.condition?.[k] || 0, hasBase);
  const edge = pick3(current.edge?.current, theirs.edge?.current, base?.edge?.current, hasBase);
  m.edge = { ...(current.edge || {}), current: Math.max(0, Math.min(m.attributes.EDG ?? 0, Number(edge) || 0)) };

  // Tradition (actor.magic.tradition, 47-magic): Chummer's wins when it changed; never erased by a file without one.
  const tradition = pick3(current.magic?.tradition, theirs.magic?.tradition, base?.magic?.tradition, hasBase) ?? current.magic?.tradition;
  if (tradition) m.magic = { ...(current.magic || {}), tradition };
  m.skills = mergeSkills(current.skills, theirs.skills, base?.skills || null);
  const oursGuids = new Set<string>();
  for (const l of LISTS) for (const it of Array.isArray(current[l]) ? current[l] : []) if (it?.chummerGuid) oursGuids.add(it.chummerGuid);
  for (const l of LISTS) {
    if (l === 'complexForms' && !current.complexForms && !theirs.complexForms) continue;
    m[l] = mergeList(current[l] || [], theirs[l] || [], base ? base[l] || [] : null, oursGuids);
  }
  if (!m.complexForms?.length) delete m.complexForms;
  resolveMountRefs(m);
  releaseWeapons(m as Actor); // a vehicle or a mount deleted on one side: its weapons come off
  // Containers (Chummer locations, ids chum_<guid>): the app's are kept, the file's new ones are added (items may point at them).
  const cts = Array.isArray(current.containers) ? [...current.containers] : [];
  for (const ct of Array.isArray(theirs.containers) ? theirs.containers : []) if (ct?.id && !cts.some((x) => x?.id === ct.id)) cts.push({ ...ct });
  // Bags (ids chumgear_<guid>, itemId = the bag's gear item): the parse gave the item a fresh id, point at the merged one.
  for (let i = 0; i < cts.length; i++) {
    const ct = cts[i];
    if (!ct?.itemId || (m.gear || []).some((g: FieldRec) => g?.id === ct.itemId)) continue;
    const guid = (theirs.gear || []).find((g: FieldRec) => g?.id === ct.itemId)?.chummerGuid;
    const mine = guid && (m.gear || []).find((g: FieldRec) => g?.chummerGuid === guid);
    cts[i] = mine ? { ...ct, itemId: mine.id } : (({ itemId: _drop, ...rest }) => rest)(ct);
  }
  if (cts.length) m.containers = cts;
  // Keep the previous sync point when merging: app-side karma/nuyen entries made since then are not in the uploaded
  // file and must still become Chummer expenses at the next export (entries flagged `chummer` are skipped).
  m.chummer = { ...theirs.chummer, importedAt: current.chummer?.importedAt || theirs.chummer.importedAt, syncedAt: hasBase ? current.chummer?.syncedAt || now : now, updatedAt: now };
  const dk = m.karma - (current.karma || 0);
  const dn = m.nuyen - (current.nuyen || 0);
  const i18n: I18nEntry = fileName ? { key: tk('Updated from Chummer ({file})'), params: { file: fileName } } : { key: tk('Updated from Chummer') };
  m.history = [...(current.history || [])];
  addHistory(m, { chummer: true, text: formatSource(i18n.key, i18n.params), i18n, ...(dk ? { karma: dk } : {}), ...(dn ? { nuyen: dn } : {}) }, now);
  return m as Actor;
}

// ---------------------------------------------------------------------------
// Diff (shown before applying)
// ---------------------------------------------------------------------------
// Labels are French keys (stored with pending requests); the Chummer UI shows them with t().
const LIST_LABELS: Record<string, string> = {
  weapons: tk('Weapons'), armor: tk('pl::Armor'), augmentations: tk('Augmentations'), gear: tk('Gear'), vehicles: tk('Vehicles'), contacts: tk('Contacts'), sins: tk('SIN'),
  qualities: tk('Qualities'), powers: tk('Powers'), spells: tk('Spells'), knowledge: tk('pl::Knowledge'), complexForms: tk('Complex Forms'),
  lifestyles: tk('Lifestyles'), martialArts: tk('Martial arts'),
};
const ITEM_FIELDS: Record<string, string[]> = {
  gear: ['qty', 'rating'], armor: ['rating', 'equipped'], augmentations: ['rating', 'grade', 'essence'], contacts: ['connection', 'loyalty'], powers: ['level'], knowledge: ['rating'], sins: ['rating'],
  lifestyles: ['monthsPaid', 'monthlyCost'], martialArts: ['rating'],
};
/** Nested lists compared by name in the diff (accessories, mods, lifestyle qualities, techniques). */
const SUB_DIFF: Record<string, string> = { weapons: 'accessories', armor: 'mods', vehicles: 'mods', lifestyles: 'qualities', martialArts: 'techniques' };
const subNames = (it: FieldRec | undefined, sub: string): string[] => (Array.isArray(it?.[sub]) ? it![sub] : []).map((x: FieldRec) => x.name).sort();
const label = (it: FieldRec): string => (it.rating && !['contacts'].includes(it.kind) ? `${it.name}` : it.name);

/** { scalars: [{ label, from, to }], attributes: [...], skills: [...], lists: [{ list, label, added, removed, changed }], empty } */
export function diffActors(beforeActor: Actor | ParsedActor, afterActor: Actor | ParsedActor): ActorDiff {
  // Compared field by field (lists by name): handled as records below.
  const before = beforeActor as FieldRec;
  const after = afterActor as FieldRec;
  const scalars: DiffScalar[] = [];
  const push = (lbl: string, a: unknown, b: unknown, fmt: (x: unknown) => unknown = (x) => x) => {
    if (!eq(a ?? '', b ?? '')) scalars.push({ label: lbl, from: isEmpty(a) ? '—' : fmt(a), to: isEmpty(b) ? '—' : fmt(b) });
  };
  push(tk('Name'), before.name, after.name);
  push(tk('Metatype'), before.metatype, after.metatype);
  push(tk('Karma'), before.karma, after.karma);
  push(tk('Career Karma'), before.karmaTotal, after.karmaTotal);
  push(tk('Nuyen'), before.nuyen, after.nuyen, fmtNuyen);
  push(tk('Street Cred'), before.streetCred || 0, after.streetCred || 0);
  push(tk('Notoriety'), before.notoriety || 0, after.notoriety || 0);
  push(tk('Public Awareness'), before.publicAwareness || 0, after.publicAwareness || 0);
  push(tk('Initiative Dice'), before.initiative?.dice || 1, after.initiative?.dice || 1);
  push(tk('Physical damage'), before.condition?.physical || 0, after.condition?.physical || 0);
  push(tk('Stun damage'), before.condition?.stun || 0, after.condition?.stun || 0);
  push(tk('Concept'), before.concept, after.concept);
  if (!eq(before.bio || '', after.bio || '')) scalars.push({ label: tk('Description'), from: '…', to: tk('changed') });
  if (!eq(before.notes || '', after.notes || '')) scalars.push({ label: tk('Notes'), from: '…', to: tk('pl::changed') });

  const attributes: ActorDiff['attributes'] = [];
  for (const k of ['BOD', 'AGI', 'REA', 'STR', 'WIL', 'LOG', 'INT', 'CHA', 'EDG', 'MAG', 'RES', 'ESS']) {
    const a = before.attributes?.[k];
    const b = after.attributes?.[k];
    const aa = before.augmented?.[k] || 0;
    const ba = after.augmented?.[k] || 0;
    if (!eq(a, b) || aa !== ba) attributes.push({ key: k, label: (ATTR_LABELS as Record<string, string>)[k] || k, from: isEmpty(a) ? '—' : `${a}${aa ? ` (+${aa})` : ''}`, to: isEmpty(b) ? '—' : `${b}${ba ? ` (+${ba})` : ''}` });
  }
  const skills: ActorDiff['skills'] = [];
  const S0 = new Map<string, Skill>((before.skills || []).map((s: Skill) => [s.id, s]));
  const S1 = new Map<string, Skill>((after.skills || []).map((s: Skill) => [s.id, s]));
  for (const id of new Set([...S0.keys(), ...S1.keys()])) {
    const a = S0.get(id);
    const b = S1.get(id);
    if ((a?.rating || 0) !== (b?.rating || 0) || (a?.spec || '') !== (b?.spec || '')) {
      skills.push({ id, name: (b || a)!.name, from: a ? `${a.rating}${a.spec ? ` (${a.spec})` : ''}` : '—', to: b ? `${b.rating}${b.spec ? ` (${b.spec})` : ''}` : '—' });
    }
  }
  const lists: ActorDiff['lists'] = [];
  for (const l of Object.keys(LIST_LABELS)) {
    const A: FieldRec[] = before[l] || [];
    const Bl: FieldRec[] = after[l] || [];
    const idsA = new Map(A.map((i) => [i.id, i]));
    const idsB = new Map(Bl.map((i) => [i.id, i]));
    const added = Bl.filter((i) => !idsA.has(i.id)).map(label);
    const removed = A.filter((i) => !idsB.has(i.id)).map(label);
    const changed: string[] = [];
    for (const i of Bl) {
      const o = idsA.get(i.id);
      if (!o) continue;
      const fields = (ITEM_FIELDS[l] || []).filter((f) => !eq(o[f], i[f]));
      const sub = SUB_DIFF[l];
      const subA = sub ? subNames(o, sub) : [];
      const subB = sub ? subNames(i, sub) : [];
      const subChange = sub && !eq(subA, subB) ? [...subB.filter((n) => !subA.includes(n)).map((n) => `+${n}`), ...subA.filter((n) => !subB.includes(n)).map((n) => `−${n}`)].join(', ') : '';
      if (fields.length) changed.push(`${i.name} (${fields.map((f) => `${f} ${o[f] ?? '—'} → ${i[f] ?? '—'}`).join(', ')}${subChange ? `, ${subChange}` : ''})`);
      else if (subChange) changed.push(`${i.name} (${subChange})`);
      else if (o.name !== i.name) changed.push(`${o.name} → ${i.name}`);
    }
    if (added.length || removed.length || changed.length) lists.push({ list: l, label: LIST_LABELS[l], added, removed, changed });
  }
  return { scalars, attributes, skills, lists, empty: !scalars.length && !attributes.length && !skills.length && !lists.length };
}
