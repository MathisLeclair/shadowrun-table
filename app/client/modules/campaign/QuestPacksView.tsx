// GM campaign page, « Quest packs » tab (docs/modules/quest-packs.md): the built-in library of ready-made runs and
// campaigns, importing a pack file (.quest.json), exporting this campaign (whole, or chosen acts) to one. An import adds to the campaign, never replaces.
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Badge, Button, Empty, Field, Markdown, Modal, Panel, Select, TextInput } from '../../lib/ui.tsx';
import { api, send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, tn } from '../../lib/i18n.ts';
import { withUploads } from '../sheet/runner-file.tsx';
import { slugify } from '../sheet/sheet-data.ts';
import { campaignOf, cx } from './common.tsx';
import type { GameView, Host, QuestPack, QuestPackCounts, QuestPackListing, QuestPackMeta } from '../../../shared/types.ts';
import type { CampaignNav } from './types.ts';

const QUEST_FORMAT = 'shadowrun-table/quest';
const isQuestPack = (v: unknown): v is QuestPack => !!v && typeof v === 'object' && (v as { format?: unknown }).format === QUEST_FORMAT && Array.isArray((v as { quests?: unknown }).quests);

interface ImportSummary {
  title: string;
  quests: string[];
  templates: number;
  actors: number;
  maps: string[];
  handouts: number;
  docs: string[];
}

function countsOf(p: QuestPack): QuestPackCounts {
  return {
    acts: (p.acts || []).length, quests: p.quests.length, handouts: (p.handouts || []).length, npcs: (p.templates || []).length + (p.actors || []).length,
    maps: (p.maps || []).length, hosts: (p.hosts || []).length, docs: (p.docs || []).length, files: Object.keys(p.files || {}).length,
  };
}

/** « 3 acts · 12 quests · 6 NPCs · 1 map · 1 handout ». */
function CountsLine({ c }: { c: QuestPackCounts }) {
  const parts = [
    c.acts > 1 ? tn(c.acts, '{n} act', '{n} acts') : '',
    tn(c.quests, '{n} quest', '{n} quests'),
    c.npcs ? tn(c.npcs, '{n} NPC', '{n} NPCs') : '',
    c.maps ? tn(c.maps, '{n} map', '{n} maps') : '',
    c.hosts ? tn(c.hosts, '{n} Matrix host', '{n} Matrix hosts') : '',
    c.handouts ? tn(c.handouts, '{n} handout', '{n} handouts') : '',
    c.docs ? tn(c.docs, '{n} document', '{n} documents') : '',
    c.files ? tn(c.files, '{n} image', '{n} images') : '',
  ].filter(Boolean);
  return <span className="muted small">{parts.join(' · ')}</span>;
}

/** Title line, credits and summary of a pack. */
function PackMeta({ meta, counts }: { meta: QuestPackMeta; counts: QuestPackCounts }) {
  return (
    <div className="qp-meta">
      <div className="row gap-s qp-badges">
        <Badge color="cyan">{meta.lang.toUpperCase()}</Badge>
        <Badge color={meta.kind === 'campaign' ? 'magenta' : 'dim'}>{meta.kind === 'campaign' ? t('pack::Campaign') : t('pack::Run')}</Badge>
        {meta.players && <Badge>{meta.players}</Badge>}
        {meta.rewards && <Badge color="amber">{meta.rewards}</Badge>}
        {meta.tags.map((tag) => (
          <Badge key={tag} color="dim">
            {tag}
          </Badge>
        ))}
      </div>
      {meta.summary && <Markdown className="qp-summary" text={meta.summary} />}
      <CountsLine c={counts} />
      <div className="faint small">
        {[meta.author && t('By {author}', { author: meta.author }), meta.license && t('License: {license}', { license: meta.license }), meta.source].filter(Boolean).join(' · ')}
      </div>
    </div>
  );
}

/** Where the imported quests go, then the import itself. `run(target)` does the import and returns its summary. */
interface ImportTarget {
  actId: string;
  /** Into a new storyline named after the pack, played at once (docs/modules/storylines.md). */
  storyline: boolean;
}
function ImportDialog({ game, meta, counts, run, onClose, onDone }: {
  game: GameView;
  meta: QuestPackMeta;
  counts: QuestPackCounts;
  run: (target: ImportTarget) => Promise<ImportSummary>;
  onClose: () => void;
  onDone: (s: ImportSummary) => void;
}) {
  const c = campaignOf(game);
  const [actId, setActId] = useState('new');
  // 'here': this storyline · 'storyline': a new one
  const [where, setWhere] = useState<'here' | 'storyline'>('here');
  const storylines = game.storylines && 'list' in game.storylines ? game.storylines : null;
  const playing = storylines?.list.find((m) => m.id === storylines.activeId)?.title || '';
  const [busy, setBusy] = useState(false);
  const tableLang = game.config?.lang;
  const go = async () => {
    setBusy(true);
    try {
      const s = await run({ actId: where === 'storyline' ? 'new' : actId, storyline: where === 'storyline' });
      toast(t('“{title}” imported: {n} quest(s) added', { title: s.title, n: s.quests.length }), 'success');
      onDone(s);
    } catch (err) {
      toast((err as Error).message || t('Import failed'), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t('Import “{title}”', { title: meta.title })}
      onClose={onClose}
      width={620}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" disabled={busy} onClick={go}>
            {busy ? t('Importing…') : t('Import')}
          </Button>
        </>
      }
    >
      <PackMeta meta={meta} counts={counts} />
      {tableLang && meta.lang !== tableLang && <div className="camp-warn small camp-mt">{t('This pack is written in another language than the table’s.')}</div>}
      {storylines && (
        <Field label={t('Storyline')} className="camp-mt">
          <Select<'here' | 'storyline'>
            value={where}
            onChange={setWhere}
            options={[
              { value: 'here', label: t('The storyline being played ({title})', { title: playing }) },
              { value: 'storyline', label: t('A new storyline “{title}”, played at once', { title: meta.title }) },
            ]}
          />
        </Field>
      )}
      {where === 'storyline' ? (
        <p className="small camp-mt">{t('The current storyline is put away as it is (switch back from the Storylines tab). The characters, bestiary and maps carry over.')}</p>
      ) : meta.kind === 'campaign' ? (
        <p className="small camp-mt">{t('A campaign arrives whole: its acts are added after yours, in their order.')}</p>
      ) : (
        <Field label={t('Add the quests to')} className="camp-mt">
          <Select
            value={actId}
            onChange={setActId}
            options={[{ value: 'new', label: t('The pack’s own act(s) (new)') }, ...c.acts.map((a) => ({ value: a.id, label: a.title }))]}
          />
        </Field>
      )}
      <p className="muted small">
        {t('Nothing on this table is replaced: the quests arrive as upcoming and the handouts hidden; NPC templates go to the bestiary (folder “{folder}”), NPCs, maps and Matrix hosts (hidden) join the others.', { folder: meta.title })}
      </p>
    </Modal>
  );
}

/** A checkbox that can show « some of it » (an act with only some quests ticked). */
function TriCheck({ checked, partial, onChange }: { checked: boolean; partial: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />;
}

/**
 * Export form. The unit is the act: the whole campaign (every act, quest, handout and thread), or chosen acts with all
 * their quests (a single quest can still be picked on its own), plus the handouts, threads and Matrix hosts to bring along; credits.
 * A host linked to a map of the chosen quests always comes (shown ticked, locked).
 */
function ExportPanel({ game }: { game: GameView }) {
  const c = campaignOf(game);
  const [whole, setWhole] = useState(true);
  const [quests, setQuests] = useState<string[]>([]);
  const [handouts, setHandouts] = useState<string[]>([]);
  const [threads, setThreads] = useState<string[]>([]);
  const [hosts, setHosts] = useState<string[]>([]);
  const [meta, setMeta] = useState({ title: '', summary: '', author: '', license: '', source: '', players: '', rewards: '', tags: '' });
  const [busy, setBusy] = useState(false);
  const toggle = (list: string[], set: (v: string[]) => void, id: string, on: boolean) => set(on ? [...list, id] : list.filter((x) => x !== id));
  const field = (k: keyof typeof meta) => (v: string) => setMeta((m) => ({ ...m, [k]: v }));
  const byAct = c.acts.map((a) => ({ act: a, quests: c.quests.filter((q) => q.actId === a.id) })).filter((g) => g.quests.length);
  const orphans = c.quests.filter((q) => !c.acts.some((a) => a.id === q.actId));
  // Acts whose quests are all ticked go as acts; the other ticked quests on their own.
  const fullActs = byAct.filter((g) => g.act.id && g.quests.every((q) => quests.includes(q.id))).map((g) => g.act.id);
  const loose = quests.filter((id) => !fullActs.includes(c.quests.find((q) => q.id === id)?.actId || ''));
  const actsOut = whole ? c.acts.length : new Set(quests.map((id) => c.quests.find((q) => q.id === id)?.actId)).size;
  const isCampaign = whole || actsOut > 1;
  const canExport = whole ? c.quests.length > 0 : quests.length > 0;

  const allHosts = (Object.values(game.matrix?.hosts || {}) as Host[]).sort((a, b) => a.name.localeCompare(b.name));
  // Same rule as the server (quest-pack.ts): homes and vehicle interiors are not exported, so they bring no host.
  const mapsOut = new Set(c.quests.filter((q) => quests.includes(q.id)).flatMap((q) => q.maps).filter((id) => game.maps[id] && !game.maps[id].home && !game.maps[id].interior));
  const isLinked = (h: Host) => (h.devices || []).some((d) => d.link && mapsOut.has(d.link.mapId));

  const doExport = async () => {
    setBusy(true);
    try {
      const tags = meta.tags.split(',').map((s) => s.trim()).filter(Boolean);
      const body = whole
        ? { whole: true, meta: { ...meta, tags, lang: game.config?.lang } }
        : { actIds: fullActs, questIds: loose, handoutIds: handouts, threadIds: threads, hostIds: hosts, meta: { ...meta, tags, lang: game.config?.lang } };
      const pack = await api<QuestPack>('/api/questpacks/export', { method: 'POST', body });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: 'application/json' }));
      a.download = `${slugify(pack.meta.title) || 'quest'}.quest.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (err) {
      toast((err as Error).message || t('Export failed'), 'error');
    }
    setBusy(false);
  };

  return (
    <Panel title={t('Export')} className="qp-export">
      <p className="muted small">
        {t('One file with the acts and quests, their NPCs, maps, Matrix hosts, linked documents and images. Share only what you wrote yourself or what its license lets you share.')}
      </p>
      <div className="camp-seg camp-mb">
        <button type="button" className={cx(whole && 'active')} onClick={() => setWhole(true)}>
          {t('The whole campaign')}
        </button>
        <button type="button" className={cx(!whole && 'active')} onClick={() => setWhole(false)}>
          {t('Chosen acts')}
        </button>
      </div>
      <div className="qp-export-grid">
        <div>
          {whole ? (
            <div className="small">
              <div>{[tn(c.acts.length, '{n} act', '{n} acts'), tn(c.quests.length, '{n} quest', '{n} quests'), tn(c.handouts.length, '{n} handout', '{n} handouts'), tn(c.threads.length, '{n} plot thread', '{n} plot threads'), tn(allHosts.length, '{n} Matrix host', '{n} Matrix hosts')].join(' · ')}</div>
              <p className="muted">{t('Every act and quest in its order, every handout (hidden) and plot thread, the news of the quests, every Matrix host of the table. Sessions, notes and the player recap stay here.')}</p>
            </div>
          ) : (
            <>
              <div className="camp-md-label">{t('Acts and quests')}</div>
              {!byAct.length && !orphans.length && <div className="faint small camp-none">{t('No quest yet.')}</div>}
              {[...byAct, ...(orphans.length ? [{ act: { id: '', title: t('No act'), summary: '' }, quests: orphans }] : [])].map(({ act, quests: list }) => {
                const on = list.filter((q) => quests.includes(q.id)).length;
                const setAll = (v: boolean) => setQuests(v ? [...new Set([...quests, ...list.map((q) => q.id)])] : quests.filter((id) => !list.some((q) => q.id === id)));
                return (
                  <div key={act.id || 'none'} className="qp-group">
                    <label className="qp-check qp-act">
                      <TriCheck checked={on === list.length} partial={on > 0 && on < list.length} onChange={setAll} />
                      <span>{act.title}</span>
                      <span className="faint small">{tn(list.length, '{n} quest', '{n} quests')}</span>
                    </label>
                    {list.map((q) => (
                      <label key={q.id} className="qp-check qp-quest">
                        <input type="checkbox" checked={quests.includes(q.id)} onChange={(e) => toggle(quests, setQuests, q.id, e.target.checked)} />
                        <span>{q.title}</span>
                      </label>
                    ))}
                  </div>
                );
              })}
              {!!c.handouts.length && <div className="camp-md-label camp-mt">{t('Handouts')}</div>}
              {c.handouts.map((h) => (
                <label key={h.id} className="qp-check">
                  <input type="checkbox" checked={handouts.includes(h.id)} onChange={(e) => toggle(handouts, setHandouts, h.id, e.target.checked)} />
                  <span>{h.title}</span>
                </label>
              ))}
              {!!c.threads.length && <div className="camp-md-label camp-mt">{t('Plot threads')}</div>}
              {c.threads.map((th) => (
                <label key={th.id} className="qp-check">
                  <input type="checkbox" checked={threads.includes(th.id)} onChange={(e) => toggle(threads, setThreads, th.id, e.target.checked)} />
                  <span>{th.label}</span>
                </label>
              ))}
              {!!allHosts.length && <div className="camp-md-label camp-mt">{t('Matrix hosts')}</div>}
              {allHosts.map((h) => {
                const linked = isLinked(h);
                return (
                  <label key={h.id} className="qp-check">
                    <input type="checkbox" checked={linked || hosts.includes(h.id)} disabled={linked} onChange={(e) => toggle(hosts, setHosts, h.id, e.target.checked)} />
                    <span>{h.name}</span>
                    {linked && <span className="faint small">{t('linked to a map of these quests')}</span>}
                  </label>
                );
              })}
            </>
          )}
        </div>
        <div>
          <Field label={t('Title')} hint={whole ? t('Empty: the campaign’s name') : t('Empty: the quest’s or the act’s title')}>
            <TextInput live value={meta.title} onChange={field('title')} />
          </Field>
          <Field label={t('Summary')}>
            <TextInput live multiline rows={3} value={meta.summary} onChange={field('summary')} placeholder={t('The hook, in a few lines (markdown)')} />
          </Field>
          <div className="qp-two">
            <Field label={t('Author')}>
              <TextInput live value={meta.author} onChange={field('author')} />
            </Field>
            <Field label={t('License')}>
              <TextInput live value={meta.license} onChange={field('license')} placeholder="CC-BY 4.0" />
            </Field>
            <Field label={t('Players')}>
              <TextInput live value={meta.players} onChange={field('players')} placeholder={t('3–5 runners')} />
            </Field>
            <Field label={t('Rewards')}>
              <TextInput live value={meta.rewards} onChange={field('rewards')} placeholder={t('8 Karma, 10,000 ¥ each')} />
            </Field>
          </div>
          <Field label={t('Source')}>
            <TextInput live value={meta.source} onChange={field('source')} placeholder="https://…" />
          </Field>
          <Field label={t('Tags')} hint={t('Separated by commas')}>
            <TextInput live value={meta.tags} onChange={field('tags')} />
          </Field>
          <div className="row gap-s">
            <Button variant="primary" disabled={busy || !canExport} onClick={doExport}>
              {busy ? t('Exporting…') : isCampaign ? t('Export as a campaign') : t('Export as a run')}
            </Button>
            {!whole && quests.length > 0 && <span className="muted small">{tn(quests.length, '{n} quest', '{n} quests')}</span>}
          </div>
        </div>
      </div>
    </Panel>
  );
}

/** A library pack; a scenario written in several languages shows one card with a language switch (the table's first). */
function LibraryCard({ pack, lang, onImport }: { pack: QuestPackListing; lang?: string; onImport: (p: Pick<QuestPackListing, 'id' | 'meta' | 'counts'>) => void }) {
  const [id, setId] = useState(pack.id);
  const variants = pack.variants || [];
  const v = variants.find((x) => x.id === id) || pack;
  return (
    <div className={cx('qp-card', v.meta.lang !== lang && 'qp-other-lang')}>
      <div className="qp-card-head">
        <h3>{v.meta.title}</h3>
        {variants.length > 1 && (
          <div className="qp-langs" role="group" aria-label={t('Language')}>
            {variants.map((x) => (
              <button key={x.id} type="button" className={cx('qp-lang', x.id === v.id && 'on')} aria-pressed={x.id === v.id} onClick={() => setId(x.id)}>
                {x.meta.lang.toUpperCase()}
              </button>
            ))}
          </div>
        )}
        <Button small variant="primary" onClick={() => onImport(v)}>
          {t('Import')}
        </Button>
      </div>
      <PackMeta meta={v.meta} counts={v.counts} />
    </div>
  );
}

export default function QuestPacksView({ game, nav }: { game: GameView; nav: CampaignNav }) {
  const [library, setLibrary] = useState<QuestPackListing[] | null>(null);
  const [libError, setLibError] = useState('');
  const [pending, setPending] = useState<{ meta: QuestPackMeta; counts: QuestPackCounts; run: (target: ImportTarget) => Promise<ImportSummary> } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lang = game.config?.lang;
  useEffect(() => {
    api<{ packs: QuestPackListing[] }>('/api/questpacks/library')
      .then((r) => setLibrary(r.packs))
      .catch((err: Error) => setLibError(err.message));
  }, []);
  // Built-in packs: the table's language first. Your own packs (quests/ folder) grouped by subfolder (one per book).
  const builtIn = useMemo(() => (library || []).filter((p) => !p.local).sort((a, b) => Number(b.meta.lang === lang) - Number(a.meta.lang === lang)), [library, lang]);
  const mine = useMemo(() => {
    const groups = new Map<string, QuestPackListing[]>();
    for (const p of (library || []).filter((x) => x.local)) groups.set(p.folder, [...(groups.get(p.folder) || []), p]);
    return [...groups.entries()];
  }, [library]);
  const card = (p: QuestPackListing) => <LibraryCard key={p.id} pack={p} lang={lang} onImport={fromLibrary} />;

  const fromLibrary = (p: Pick<QuestPackListing, 'id' | 'meta' | 'counts'>) =>
    setPending({ meta: p.meta, counts: p.counts, run: (target) => send<ImportSummary>('questpack/importLibrary', { id: p.id, ...target }) });

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast(t('This file is not valid JSON'), 'error');
    }
    if (!isQuestPack(data)) return toast(t('Not a quest pack (.quest.json)'), 'error');
    const pack = data;
    setPending({ meta: pack.meta, counts: countsOf(pack), run: async (target) => send<ImportSummary>('questpack/import', { pack: await withUploads(pack), ...target }) });
  };

  return (
    <div className="qp-page">
      <div className="camp-toolbar">
        <Button onClick={() => fileRef.current?.click()} title={t('A quest pack file (.quest.json) exported from this app')}>
          {t('Import a pack file…')}
        </Button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={onFile} />
        <span className="muted small">{t('Official adventures stay in your own books: add their PDFs to the rulebook library and build the quests here; never share them as packs.')}</span>
      </div>

      {libError && <div className="camp-warn small">{libError}</div>}
      {!!mine.length && (
        <Panel title={t('Your packs')}>
          <p className="muted small">{t('From the server’s “quests” folder. Packs made from your books are for your table only: never share them.')}</p>
          {mine.map(([folder, packs]) => (
            <div key={folder || '.'} className="qp-folder">
              {folder && <div className="camp-md-label">{folder}</div>}
              <div className="qp-grid">{packs.map(card)}</div>
            </div>
          ))}
        </Panel>
      )}

      <Panel title={t('Ready-made runs')}>
        {library && !builtIn.length && <Empty>{t('No quest pack on this server yet.')}</Empty>}
        <div className="qp-grid">{builtIn.map(card)}</div>
      </Panel>

      <ExportPanel game={game} />

      {pending && (
        <ImportDialog
          game={game}
          meta={pending.meta}
          counts={pending.counts}
          run={pending.run}
          onClose={() => setPending(null)}
          onDone={(s) => {
            setPending(null);
            if (s.quests[0]) nav.open('quest', s.quests[0]);
          }}
        />
      )}
    </div>
  );
}
