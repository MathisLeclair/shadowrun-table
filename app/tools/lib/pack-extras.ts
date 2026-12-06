// What the book's text can't give a pack (its maps and handout pictures), added by hand: quests/_sources/<CODE>.extras.json,
// merged by `adventure-packs.ts build` into the pack it names. Pure: the caller reads the files.
//
//   {
//     "pack": "splintered-state",           // slug of the pack (its file name without NN-); left out = every pack of the book
//     "handouts": [{ "title": "…", "body": "…", "image": "assets/zoo.png", "gmNotes": "…" }],
//     "maps": [{ "name": "…", "quest": "q1", "tiles": ["#..#"], "doors": [], "regions": [], …GameMap fields }]
//   }
//
// An image is a path relative to quests/_sources: its bytes go in `pack.files` under « /pack-files/<name> », the
// key the import replaces with the table's own upload URL. A map goes to `pack.maps` and to the `maps` of its quest
// (`quest`: the quest id in the pack, else the first quest). Handouts start hidden, like the read-aloud ones.
import type { GameMap, Handout, QuestPack } from '../../shared/types.ts';

export interface PackExtras {
  pack?: string;
  handouts?: Array<Partial<Handout> & { title: string }>;
  maps?: Array<Partial<GameMap> & { name: string; tiles: string[]; quest?: string }>;
}

const IMAGE = /\.(png|jpe?g|webp|gif|svg)$/i;

/** `pack` with the extras added; `readFile(relPath)` returns the bytes of an image of quests/_sources. */
export function applyExtras(pack: QuestPack, extras: PackExtras, readFile: (rel: string) => Uint8Array): QuestPack {
  const out: QuestPack = { ...pack, handouts: [...pack.handouts], maps: [...pack.maps], quests: pack.quests.map((q) => ({ ...q, maps: [...q.maps] })), files: { ...pack.files } };
  const embed = (rel: string): string => {
    if (!rel) return '';
    if (/^(https?:)?\/\//.test(rel) || rel.startsWith('/')) return rel;
    const name = rel.split(/[\\/]/).pop() || 'image.png';
    if (!IMAGE.test(name)) throw new Error(`extras: ${rel} is not an image`);
    const key = `/pack-files/${name}`;
    if (!out.files[key]) out.files[key] = { name, data: Buffer.from(readFile(rel)).toString('base64') };
    return key;
  };
  let n = 0;
  const free = (prefix: string, taken: Set<string>): string => {
    while (taken.has(`${prefix}${++n}`));
    return `${prefix}${n}`;
  };
  const handoutIds = new Set(out.handouts.map((h) => h.id));
  for (const h of extras.handouts || []) {
    const id = h.id && !handoutIds.has(h.id) ? h.id : free('hox', handoutIds);
    handoutIds.add(id);
    out.handouts.push({ id, title: h.title, body: h.body || '', image: embed(h.image || ''), revealedTo: [], ts: 0, gmNotes: h.gmNotes || '' } as Handout);
  }
  const mapIds = new Set(out.maps.map((m) => m.id));
  n = 0;
  for (const raw of extras.maps || []) {
    const { quest, ...m } = raw;
    const id = m.id && !mapIds.has(m.id) ? m.id : free('mapx', mapIds);
    mapIds.add(id);
    const map = { ...m, id, width: m.width ?? Math.max(...m.tiles.map((r) => r.length)), height: m.height ?? m.tiles.length } as GameMap;
    if (map.background?.url) map.background = { ...map.background, url: embed(map.background.url) };
    out.maps.push(map);
    const q = out.quests.find((x) => x.id === quest) || out.quests[0];
    if (q && !q.maps.includes(id)) q.maps.push(id);
  }
  return out;
}

/** The extras meant for this pack (by slug), or null. */
export function extrasFor(extras: PackExtras | null, slug: string): PackExtras | null {
  if (!extras) return null;
  return !extras.pack || extras.pack === slug ? extras : null;
}
