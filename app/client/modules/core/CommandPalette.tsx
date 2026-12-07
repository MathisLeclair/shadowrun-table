// Command palette (#210): Ctrl/⌘ + K or the ⌕ header button. One search over everything the user can see (their view:
// characters, inventories, campaign, board, notes, maps, log), the catalog, the GM's map library and documents, and
// the rulebooks (server search, loaded after the rest); plus commands (go to a tab, start combat, roll a skill…).
// Engine: lib/search.ts; index: lib/search-index.ts; openers: modules/search-kinds.ts. Docs: docs/modules/command-palette.md.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { send, loadCatalog, type GameProps } from '../../lib/net.ts';
import { useUI, getUI, setUI, goTab, openSheet } from '../../lib/ui-store.ts';
import { t, tk, getLang } from '../../lib/i18n.ts';
import { search, groupHits, type SearchEntry, type SearchHit } from '../../lib/search.ts';
import { buildIndex, catalogEntries, mapLibraryEntries, docEntries, type CatalogLike, type SearchKind } from '../../lib/search-index.ts';
import { searchKinds } from '../search-kinds.ts';
import { bookHits } from '../books/search.ts';
import { SHOP_FILES, FILE_LABELS } from '../shop/rules.ts';
import { loadLibrary } from '../map/maplib-client.ts';
import { reloadDocs } from '../campaign/common.tsx';
import { RollDialog } from '../sheet/RollDialog.tsx';
import { skillName } from '../sheet/common.tsx';
import { openHelp } from './Onboarding.tsx';
import { advanceClock, openClock } from '../clock/Clock.tsx';
import { SKILL_BY_ID, skillKey } from '/shared/sr5.ts';
import type { TabEntry } from '../registry.ts';
import type { RollPreset } from '../sheet/types.ts';
import type { Actor, GameView } from '../../../shared/types.ts';
import './palette.css';

/** Results shown per group before « N more ». */
const PER_GROUP = 6;
/** Rulebook search: from this many characters, after this pause. */
const BOOK_MIN = 3;
const BOOK_DELAY = 350;

export const openPalette = () => setUI({ paletteOpen: true });
const closePalette = () => setUI({ paletteOpen: false });

const COMMAND: SearchKind = { group: tk('Commands'), icon: '›', open: (e) => e.run?.() };
const kindOf = (kind: string): SearchKind => (kind === 'command' ? COMMAND : searchKinds[kind] || { group: kind, icon: '·', open: () => {} });

/** ⌕ button of the top bar. */
export function PaletteButton() {
  const mac = /Mac|iP(hone|ad)/.test(navigator.platform || '');
  return (
    <button type="button" className="icon-btn pal-btn" title={t('Search everything ({keys})', { keys: mac ? '⌘K' : 'Ctrl+K' })} aria-label={t('Search everything')} onClick={openPalette}>
      ⌕
    </button>
  );
}

interface PaletteProps extends GameProps {
  /** Main tabs this user sees (« Go to » commands). */
  tabs: TabEntry[];
  /** Dock tabs this user sees. */
  docks: TabEntry[];
}

/** Mounted once by the shell: the shortcut, the palette when open, and a roll dialog started from it. */
export function CommandPalette({ game, tabs, docks }: PaletteProps) {
  const open = !!useUI().paletteOpen;
  const [rolling, setRolling] = useState<{ actorId: string; preset: RollPreset } | null>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setUI({ paletteOpen: !getUI().paletteOpen });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const roller = rolling ? game.actors?.[rolling.actorId] : null;
  return (
    <>
      {open && <Palette game={game} tabs={tabs} docks={docks} onRoll={(actorId, preset) => setRolling({ actorId, preset })} />}
      {rolling && roller && 'attributes' in roller && <RollDialog game={game} actor={roller as Actor} preset={rolling.preset} onClose={() => setRolling(null)} />}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Data fetched apart: loaded once per page, on first open
// ---------------------------------------------------------------------------------------------------------------------

interface Extra {
  catalog: Array<{ file: string; list: CatalogLike[] }>;
  lib: Array<{ slug: string; name: string; nameFr?: string; tags?: string[]; description?: string }>;
  docs: Array<{ name: string }>;
}
const CATALOG_FILES = [...SHOP_FILES, 'spells', 'powers', 'qualities', 'martialarts'];
let extraCache: Partial<Extra> = {};
let extraGm: Promise<void> | null = null;
let extraAll: Promise<void> | null = null;

function useExtraEntries(gm: boolean): SearchEntry[] {
  const [, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    const done = () => alive && bump((n) => n + 1);
    if (!extraAll)
      extraAll = Promise.all(CATALOG_FILES.map((file) => loadCatalog<CatalogLike>(file).then((list) => ({ file, list: Array.isArray(list) ? list : [] }), () => ({ file, list: [] })))).then((catalog) => {
        extraCache.catalog = catalog;
      });
    extraAll.then(done);
    if (gm) {
      if (!extraGm)
        extraGm = Promise.all([
          loadLibrary().then((r) => (extraCache.lib = r?.maps || []), () => {}),
          reloadDocs().then((d) => (extraCache.docs = d || []), () => {}),
        ]).then(() => {});
      extraGm.then(done);
    }
    return () => {
      alive = false;
    };
  }, [gm]);
  const lang = getLang();
  const { catalog, lib, docs } = extraCache;
  return useMemo(
    () => [
      ...(catalog || []).flatMap((c) => catalogEntries(c.file, FILE_LABELS[c.file] || c.file, c.list)),
      ...(gm ? mapLibraryEntries(lib || []) : []),
      ...(gm ? docEntries(docs || []) : []),
    ],
    [catalog, lib, docs, gm, lang]
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------------

/** Characters this user rolls for: their own; the GM, the one of the selected token. */
function rollers(game: GameView): Actor[] {
  const full = (id: string | null | undefined) => {
    const a = id ? game.actors?.[id] : null;
    return a && 'attributes' in a && a.attributes ? (a as Actor) : null;
  };
  if (game.me.role === 'gm') {
    const tokId = getUI().selectedTokenIds?.[0];
    if (!tokId) return [];
    for (const m of Object.values(game.maps || {})) {
      const tok = (m.tokens || []).find((tt) => tt.id === tokId);
      if (tok) return [full(tok.actorId)].filter((a): a is Actor => !!a);
    }
    return [];
  }
  return (game.me.characterIds || []).map(full).filter((a): a is Actor => !!a && !a.retired);
}

function buildCommands(game: GameView, tabs: TabEntry[], docks: TabEntry[], onRoll: (actorId: string, preset: RollPreset) => void): SearchEntry[] {
  const gm = game.me.role === 'gm';
  const out: SearchEntry[] = [];
  const cmd = (id: string, title: string, run: () => void, extra: Partial<SearchEntry> = {}) => out.push({ kind: 'command', id, title, run, ...extra });
  const combat = game.combat;
  if (gm) {
    if (!combat?.active) cmd('combat-start', t('Start combat'), () => send('combat/start', {}).catch(() => {}), { terms: ['Start combat', 'initiative'] });
    else {
      cmd('combat-next', t('Next turn'), () => send('combat/next', { entryId: combat.currentId || undefined }).catch(() => {}), { terms: ['Next turn', 'initiative'] });
      cmd('combat-end', t('End combat'), () => send('combat/end', {}).catch(() => {}), { terms: ['End combat'] });
    }
    // Campaign clock (#203): make time pass, or open the clock dialog.
    const clock = ['Clock', 'time', 'heure', 'horloge'];
    cmd('clock-10m', t('Clock: +10 min'), () => void advanceClock({ seconds: 600 }), { terms: [...clock, '+10 min'] });
    cmd('clock-1h', t('Clock: +1 h'), () => void advanceClock({ seconds: 3600 }), { terms: [...clock, '+1 h', 'hour'] });
    cmd('clock-sunrise', t('Clock: to the next sunrise'), () => void advanceClock({ to: 'sunrise' }), { terms: [...clock, 'sunrise', 'aube', 'lever du soleil'] });
    cmd('clock-sunset', t('Clock: to the next sunset'), () => void advanceClock({ to: 'sunset' }), { terms: [...clock, 'sunset', 'crépuscule', 'coucher du soleil'] });
    cmd('clock-open', t('Campaign clock…'), openClock, { terms: [...clock, 'date', 'downtime'] });
  }
  const mine = rollers(game);
  if (!gm && mine.length) for (const a of mine) cmd(`sheet-${a.id}`, mine.length > 1 ? t('Open the sheet of {name}', { name: a.name }) : t('Open my sheet'), () => openSheet(a.id), { terms: ['Open my sheet', a.name] });
  for (const a of mine) {
    const skills = new Map<string, string>();
    for (const s of a.skills || []) if (s?.id && (s.rating || 0) > 0) skills.set(s.id, skillName(s, s.id));
    if (!skills.has('perception')) skills.set('perception', skillName(null, 'perception'));
    for (const [id, label] of skills) {
      const en = SKILL_BY_ID[id] ? skillKey(id) : label;
      cmd(`roll-${a.id}-${id}`, mine.length > 1 || gm ? t('Roll {skill} ({name})', { skill: label, name: a.name }) : t('Roll {skill}', { skill: label }), () => onRoll(a.id, { skillId: id }), {
        terms: ['Roll', en, SKILL_BY_ID[id]?.fr || ''],
        sub: t('Roll dialog'),
      });
    }
  }
  for (const tb of tabs) cmd(`tab-${tb.id}`, t('Go to: {tab}', { tab: t(tb.label) }), () => goTab(tb.id), { terms: [tb.label, tb.id] });
  for (const d of docks) cmd(`dock-${d.id}`, t('Open the panel: {tab}', { tab: t(d.label) }), () => setUI({ dockOpen: true, dockTab: d.id }), { terms: [d.label, d.id] });
  cmd('help', t('Help for this tab'), () => openHelp(getUI().mainTab || tabs[0]?.id || 'map'), { terms: ['Help', 'aide'] });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The palette
// ---------------------------------------------------------------------------------------------------------------------

/** Text with highlighted ranges. */
function Marked({ text, marks }: { text: string; marks?: Array<[number, number]> }) {
  if (!marks?.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  marks.forEach(([a, b], i) => {
    if (a > at) parts.push(text.slice(at, a));
    parts.push(<mark key={i}>{text.slice(a, b)}</mark>);
    at = b;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

interface Group {
  group: string;
  hits: SearchHit[];
  more: number;
  loading?: boolean;
}

function Palette({ game, tabs, docks, onRoll }: PaletteProps & { onRoll: (actorId: string, preset: RollPreset) => void }) {
  const gm = game.me.role === 'gm';
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [books, setBooks] = useState<{ q: string; hits: SearchHit[] } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lang = getLang();

  const index = useMemo(() => buildIndex(game), [game, lang]);
  const extra = useExtraEntries(gm);
  const commands = useMemo(() => buildCommands(game, tabs, docks, onRoll), [game, tabs, docks, lang]);

  const cmdMode = q.trimStart().startsWith('>');
  const query = cmdMode ? q.trimStart().slice(1) : q;
  const bookQuery = !cmdMode && query.trim().length >= BOOK_MIN ? query.trim() : '';

  // Rulebooks: the server search, after a pause in typing.
  useEffect(() => {
    if (!bookQuery) return setBooks(null);
    let alive = true;
    const timer = setTimeout(() => bookHits(bookQuery).then((hits) => alive && setBooks({ q: bookQuery, hits })), BOOK_DELAY);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bookQuery]);

  const groups: Group[] = useMemo(() => {
    const asHits = (list: SearchEntry[]): SearchHit[] => list.map((entry) => ({ entry, score: 0, titleMarks: [] }));
    if (!query.trim()) return [{ group: COMMAND.group, hits: asHits(commands), more: 0 }];
    if (cmdMode) return [{ group: COMMAND.group, hits: search(commands, query, 100), more: 0 }];
    const hits = search([...commands, ...index, ...extra], query, 400);
    const out: Group[] = groupHits(hits, (k) => kindOf(k).group, 1000).map((g) => {
      const all = expanded.includes(g.group);
      return { group: g.group, hits: all ? g.hits.slice(0, 50) : g.hits.slice(0, PER_GROUP), more: all ? 0 : Math.max(0, g.hits.length - PER_GROUP) };
    });
    if (bookQuery) {
      const ready = books?.q === bookQuery;
      if (!ready) out.push({ group: tk('Rulebooks'), hits: [], more: 0, loading: true });
      else if (books.hits.length) out.push({ group: tk('Rulebooks'), hits: books.hits, more: 0 });
    }
    return out;
  }, [query, cmdMode, commands, index, extra, expanded, books, bookQuery]);

  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups]);
  const cur = flat[Math.min(sel, flat.length - 1)] || null;
  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    listRef.current?.querySelector('.pal-item.sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel, cur?.entry.kind, cur?.entry.id]);

  const go = (hit: SearchHit | null, action?: number) => {
    if (!hit) return;
    closePalette();
    const def = kindOf(hit.entry.kind);
    const acts = action !== undefined ? def.actions?.(hit.entry, game) || [] : [];
    if (action !== undefined && acts[action]) acts[action].run();
    else def.open(hit.entry, game);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!flat.length) return;
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setSel((s) => (Math.min(s, flat.length - 1) + d + flat.length) % flat.length);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, Math.min(flat.length - 1, s + (e.key === 'PageDown' ? 8 : -8))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(cur, e.ctrlKey || e.metaKey ? 0 : undefined);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (q) setQ('');
      else closePalette();
    }
  };

  const actions = cur ? kindOf(cur.entry.kind).actions?.(cur.entry, game) || [] : [];
  let n = -1;
  return (
    <div className="pal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closePalette()}>
      <div className="pal" role="dialog" aria-modal="true" aria-label={t('Search everything')}>
        <div className="pal-head">
          <span className="pal-glass" aria-hidden="true">
            ⌕
          </span>
          <input
            ref={inputRef}
            className="pal-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t('Search characters, items, campaign, notes, rules… (> for commands)')}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={cur ? `pal-${cur.entry.kind}-${cur.entry.id}` : undefined}
            spellCheck={false}
            autoComplete="off"
          />
          <kbd className="pal-kbd">Esc</kbd>
        </div>
        <div className="pal-list" id="pal-list" role="listbox" ref={listRef}>
          {groups.map((g) => (
            <div className="pal-group" key={g.group} role="group" aria-label={t(g.group)}>
              <div className="pal-group-head">{t(g.group)}</div>
              {g.loading && <div className="pal-loading">{t('Searching the rulebooks…')}</div>}
              {g.hits.map((h) => {
                const i = ++n;
                const def = kindOf(h.entry.kind);
                const isSel = cur === h;
                return (
                  <div
                    key={`${h.entry.kind}:${h.entry.id}`}
                    id={`pal-${h.entry.kind}-${h.entry.id}`}
                    role="option"
                    aria-selected={isSel}
                    className={'pal-item' + (isSel ? ' sel' : '')}
                    onMouseMove={() => i !== sel && setSel(i)}
                    onClick={() => go(h)}
                  >
                    <span className="pal-icon" aria-hidden="true">
                      {def.icon}
                    </span>
                    <span className="pal-text">
                      <span className="pal-title">
                        <Marked text={h.entry.title} marks={h.titleMarks} />
                      </span>
                      {h.entry.sub && <span className="pal-sub">{h.entry.sub}</span>}
                      {h.snippet && (
                        <span className="pal-snippet">
                          <Marked text={h.snippet} marks={h.snippetMarks} />
                        </span>
                      )}
                    </span>
                    {isSel && actions.length > 0 && (
                      <span className="pal-actions">
                        {actions.map((a, k) => (
                          <button
                            type="button"
                            key={a.label}
                            className="btn btn-small btn-ghost"
                            title={k === 0 ? t('Ctrl+Enter') : undefined}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              go(h, k);
                            }}
                          >
                            {a.label}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                );
              })}
              {g.more > 0 && (
                <button type="button" className="pal-more" onClick={() => setExpanded((x) => [...x, g.group])}>
                  {t('{n} more', { n: g.more })}
                </button>
              )}
            </div>
          ))}
          {!flat.length && !groups.some((g) => g.loading) && <div className="pal-empty">{t('Nothing found')}</div>}
        </div>
        <div className="pal-foot faint small">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t('choose')}
          </span>
          <span>
            <kbd>↵</kbd> {t('palette::open')}
          </span>
          <span>
            <kbd>&gt;</kbd> {t('commands only')}
          </span>
        </div>
      </div>
    </div>
  );
}
