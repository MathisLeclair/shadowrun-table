// Right dock « Journal & dés »: shared log (chat, whispers, rolls, system), chat composer with whispers and
// /r /w commands, and a dice roller (quick pools, limit, Chance, secret GM rolls, character skill rolls).
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button, NumberInput, Toggle, IconButton, confirmAction } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast, setUI, useUI } from '../../lib/ui-store.ts';
import { flashWhenReady, attrSel } from '../../lib/flash.ts';
import { attr } from '/shared/sr5.ts';
import { t, tn, tk, logText, attrShort, attrLabel, getLang } from '../../lib/i18n.ts';
import { isGM, ownsActor, DiceFaces, RollBadges, fmtTime, itemLabel, rollLabel, rollBreakdown, skillName } from './common.tsx';
import { RollDialog, fireText } from './RollDialog.tsx';
import { AvailRollLine } from '../shop/avail.tsx';
import { SinCheckLine } from './sins.tsx';
import { ContactRollLine } from './contacts.tsx';
import { SocialLine } from '../social/SocialLine.tsx';
import { StealthLine } from '../map/StealthLine.tsx';
import { Dice3dPicker } from './Dice3D.tsx';
import { RollDramaPicker } from './RollDrama.tsx';

import type { GameProps } from '../../lib/net.ts';
import type { Actor, GameView, LogEntry as LogEntryData } from '../../../shared/types.ts';
import type { RollPreset, ShownRoll } from './types.ts';
import './sheet.css';
import { BookRef } from '../books/BookRef.tsx';

/** Preferences of the dock kept in this browser. */
interface DockPrefs {
  pool?: number;
  filter?: string;
  roller?: boolean;
}

const LS_KEY = 'sr.logdock';
/** Entries put in the page at once (the server keeps up to 600). */
const LOG_PAGE = 150;
function loadPrefs(): DockPrefs {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function savePrefs(p: DockPrefs) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(p));
  } catch {}
}

const KIND_LABEL: Record<string, string> = { system: tk('System'), combat: tk('Combat'), shop: tk('Shop'), training: tk('Advancement'), magic: tk('Magic') };
// Labels are sent to the server as UI keys (stored in the log), shown with t().
const PAIRS = [
  ['REA', 'INT', tk('Defense')],
  ['CHA', 'WIL', tk('Composure')],
  ['CHA', 'INT', tk('Judge Intentions')],
  ['LOG', 'WIL', tk('Memory')],
  ['BOD', 'STR', tk('Lift / Carry')],
  ['BOD', 'WIL', tk('Resist toxins')],
];

/** Author shown on an entry: the GM's stored 'MJ' is translated, names stay as they are. */
const authorText = (e: LogEntryData): string =>
  e.authorI18n?.key ? t(e.authorI18n.key, e.authorI18n.params) : e.author === 'MJ' ? t('GM') : e.author || (KIND_LABEL[e.kind] ? t(KIND_LABEL[e.kind]) : '');

function authorColor(game: GameView, e: LogEntryData): string {
  const rollColor = e.roll?.actorId ? game.actors?.[e.roll.actorId]?.color : undefined;
  if (rollColor) return rollColor;
  if (e.userId === 'gm') return 'var(--magenta)';
  const u = e.userId ? game.users?.[e.userId] : undefined;
  const a = u && game.actors?.[(u.characterIds || [])[0]];
  return a?.color || 'var(--cyan)';
}

function userLabel(game: GameView, id: string): string {
  if (id === 'gm') return t('GM');
  const u = game.users?.[id];
  if (!u) return '?';
  const a = game.actors?.[(u.characterIds || [])[0]];
  return a ? `${u.name} (${a.name})` : u.name;
}

/** Actors an entry reads: the roller, the author's and whisper recipients' first characters. */
function entryActorIds(game: GameView, e: LogEntryData): string[] {
  const ids: string[] = [];
  if (e.roll?.actorId) ids.push(e.roll.actorId);
  for (const uid of [e.userId, ...(e.kind === 'whisper' ? e.to || [] : [])]) {
    const first = uid ? game.users?.[uid]?.characterIds?.[0] : undefined;
    if (first) ids.push(first);
  }
  return ids;
}

/**
 * An entry renders again only when what it reads changed (#170). The state keeps unchanged objects between syncs
 * (lib/share.ts), so identity is enough: the entry, users, me, and the actors (or social/stealth slices) it shows.
 */
function sameEntryProps(a: LogEntryProps, b: LogEntryProps): boolean {
  if (a.e !== b.e || a.gm !== b.gm) return false;
  const ga = a.game, gb = b.game;
  if (ga === gb) return true;
  if (ga.users !== gb.users || ga.me !== gb.me) return false;
  const r = a.e.roll;
  if (r?.social && (ga.social !== gb.social || ga.actors !== gb.actors)) return false;
  if (r?.stealth && (ga.stealth !== gb.stealth || ga.maps !== gb.maps || ga.actors !== gb.actors)) return false;
  return entryActorIds(ga, a.e).every((id) => ga.actors?.[id] === gb.actors?.[id]);
}

interface LogEntryProps {
  e: LogEntryData;
  game: GameView;
  gm: boolean;
}

const LogEntry = memo(LogEntryView, sameEntryProps);

function LogEntryView({ e, game, gm }: LogEntryProps) {
  const color = authorColor(game, e);
  const r = e.roll as ShownRoll | undefined; // log rolls also carry module fields (total of a 2D6 reach roll…)
  const viewActor = r?.actorId ? game.actors?.[r.actorId] : null;
  const actor = viewActor && 'attributes' in viewActor ? viewActor : null;
  const canSecond = r && actor && actor.attributes && ownsActor(game, actor.id) && !r.explode && !r.secondChance && !r.sinCheck && typeof r.hits === 'number' && (actor.edge?.current || 0) > 0 && Array.isArray(r.dice) && r.dice.some((d) => d < 5) && Date.now() - e.ts < 15 * 60 * 1000;
  const del = () => send('log/delete', { id: e.id }).catch(() => {});
  const recipients = e.kind === 'whisper' ? (e.to || []).filter((id) => id !== e.userId).map((id) => userLabel(game, id)) : [];
  return <div className={`ld-entry ld-${e.kind}${e.gmOnly ? ' ld-gmonly' : ''}`} data-log-id={e.id}>
    <div className="ld-meta">
      <span className="ld-author" style={{ color }}>{authorText(e)}</span>
      {e.kind === 'whisper' && <span className="ld-to">→ {recipients.join(', ') || t('GM')}</span>}{e.gmOnly && <span className="ld-tag" title={t('Visible to the GM only')}>{t('GM')}</span>}{KIND_LABEL[e.kind] && e.author && <span className="ld-tag">{t(KIND_LABEL[e.kind])}</span>}
      <span className="ld-time">{fmtTime(e.ts)}</span>
      {gm && <button type="button" className="ld-del" title={t('Delete this entry')} onClick={del}>✕</button>}
    </div>
    {r
      ? <div className="ld-roll">
        <div className="ld-roll-head">
          <span className="ld-label">{rollLabel(r) || logText(e)}</span>
          {typeof r.hits === 'number'
              ? <span className={'ld-hits' + (r.critGlitch ? ' crit' : r.glitch ? ' glitch' : r.hits === 0 ? ' zero' : '')}>
                {r.hits}
                <small>{' '}{tn(r.hits, 'one::hit', 'other::hits')}</small>
              </span>
              : r.total !== undefined
                ? <span className="ld-hits">{r.total}</span>
                : null}
        </div>
        <DiceFaces roll={r} small />
        <div className="ld-roll-foot">
          <span className="faint small">{r.breakdown ? rollBreakdown(r.breakdown) : r.pool ? tn(r.pool, '{n} die', '{n} dice') : ''}</span>
          <RollBadges roll={r} />
          {r.fire ? <span className="badge" title={t('Ammunition used by this shot')}>{fireText(r.fire)}</span> : null}
          {canSecond && <button type="button" className="ld-second" title={t('Reroll the dice without hits (1 Edge point)')} onClick={() => send('dice/secondChance', { logId: e.id }).catch(() => {})}>
              {t('2nd Chance')}
            </button>}
        </div>
        {r.avail ? <AvailRollLine roll={r} Dice={DiceFaces} /> : null}{r.sinCheck ? <SinCheckLine roll={r} /> : null}{r.contactRoll ? <ContactRollLine roll={r} /> : null}{r.social ? <SocialLine game={game} roll={r} /> : null}{r.stealth ? <StealthLine game={game} roll={r} /> : null}
        {Array.isArray(r.mods) && r.mods.some((m) => (m.state as string) === 'applied') && <div className="ld-roll-mods">
            {r.mods.filter((m) => (m.state as string) === 'applied').map((m) => <span className="faint small" key={m.kind + m.id}>
              {itemLabel(m)}{' '}{m.value >= 0 ? '+' : '−'}{Math.abs(m.value)}{m.kind === 'limit' ? ` (${t('limit')})` : ''}{m.book ? <>{' '}<BookRef source={m.book} page={m.page} /></> : null}
            </span>)}
          </div>}
      </div>
      : <div className="ld-text">{logText(e)}</div>}
  </div>;
}

/** <select> with optgroups to pick a quick test for an actor. */
function QuickTestSelect({ actor, onPick }: { actor: Actor | null | undefined; onPick: (preset: RollPreset) => void }) {
  if (!actor || !actor.attributes) return null;
  const skills = [...(actor.skills || [])].filter((s) => s.rating > 0).map((s) => ({ ...s, shown: skillName(s, s.id) })).sort((a, b) => String(a.shown).localeCompare(String(b.shown), getLang()));
  const kno = (actor.knowledge || []).filter((k) => !k.native);
  const attrs = ['BOD', 'AGI', 'REA', 'STR', 'WIL', 'LOG', 'INT', 'CHA', 'EDG', ...(actor.attributes.MAG != null ? ['MAG'] : []), ...(actor.attributes.RES != null ? ['RES'] : [])];
  const change = (ev: ChangeEvent<HTMLSelectElement>) => {
    const v = ev.target.value;
    ev.target.value = '';
    if (!v) return;
    const [kind, a, b, ...rest] = v.split(':');
    if (kind === 'skill') onPick({ skillId: a });
    else if (kind === 'attr') onPick({ attr: a });
    else if (kind === 'pair') onPick({ attr: a, attr2: b, label: rest.join(':') });
  };
  return <select className="input ld-quicktest" onChange={change} value="">
    <option value="">{t('Quick roll…')}</option>
    {skills.length > 0 && <optgroup label={t('Skills')}>{skills.map((s) => <option key={s.id} value={'skill:' + s.id}>{s.shown} ({s.rating})</option>)}</optgroup>}{kno.length > 0 && <optgroup label={t('pl::Knowledge')}>{kno.map((k) => <option key={k.id} value={'skill:' + k.id}>{k.name} ({k.rating})</option>)}</optgroup>}
    <optgroup label={t('Tests')}>
      {PAIRS.map(([a, b, l]) => <option key={l} value={`pair:${a}:${b}:${l}`}>{t(l)} ({attrShort(a)} + {attrShort(b)})</option>)}
    </optgroup>
    <optgroup label={t('Attributes')}>{attrs.map((k) => <option key={k} value={'attr:' + k}>{attrLabel(k)} ({attr(actor, k)})</option>)}</optgroup>
  </select>;
}

interface DiceRollerProps {
  game: GameView;
  gm: boolean;
  actorId: string;
  setActorId: (id: string) => void;
  actorOptions: Actor[];
}
function DiceRoller({ game, gm, actorId, setActorId, actorOptions }: DiceRollerProps) {
  const prefs = loadPrefs();
  const [pool, setPool] = useState(prefs.pool || 6);
  const [limit, setLimit] = useState(0);
  const [edge, setEdge] = useState(false);
  const [secret, setSecret] = useState(false);
  const [dialog, setDialog] = useState<RollPreset | null>(null);
  const viewActor = actorId ? game.actors?.[actorId] : null;
  const actor = viewActor && 'attributes' in viewActor ? viewActor : null;
  const canEdge = !!actor && !!actor.attributes && (actor.edge?.current || 0) > 0;
  const roll = async (n: number | string) => {
    const p = Math.max(1, Math.min(60, Number(n) || 1));
    savePrefs({ ...loadPrefs(), pool: p });
    try {
      await send('dice/roll', {
        pool: p, label: `${p} dé${p > 1 ? 's' : ''}`, actorId: actor ? actor.id : undefined, // i18n-ignore: stored French label, shown with rollLabel()
        limit: limit > 0 ? limit : null, explode: edge && canEdge, secret: gm && secret,
      });
      if (edge) setEdge(false);
    } catch {}
  };
  return <div className="ld-roller">
    <div className="ld-grid">
      {Array.from({ length: 20 }, (_, i) => <button key={i} type="button" className={'ld-q' + (i + 1 === pool ? ' on' : '')} title={tn(i + 1, 'Roll {n} die', 'Roll {n} dice')} onClick={() => { setPool(i + 1); roll(i + 1); }}>
        {i + 1}
      </button>)}
    </div>
    <div className="row wrap ld-roller-row">
      <NumberInput small value={pool} min={1} max={60} onChange={setPool} />
      <Button small variant="primary" onClick={() => roll(pool)}>{t('Roll {n}', { n: pool })}</Button>
      <span className="ld-limit" title={t('Limit (0 = none)')}>
        {t('lim.')}{' '}
        <NumberInput small value={limit} min={0} max={30} onChange={setLimit} />
      </span>
    </div>
    <div className="row wrap ld-roller-row">
      {actorOptions.length > 0 && <select className="input ld-actor" value={actorId || ''} onChange={(e) => setActorId(e.target.value)}>
        {gm && <option value="">{t('— GM —')}</option>}{actorOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>}
      {actor && <QuickTestSelect actor={actor} onPick={(preset) => setDialog({ ...preset, _k: Date.now() })} />}
    </div>
    <div className="row wrap ld-roller-row">
      {actor && actor.attributes && <Toggle value={edge && canEdge} onChange={(v) => (canEdge ? setEdge(v) : toast(t('{name} has no Edge left', { name: actor.name }), 'warn'))} label={t('Edge ({n})', { n: actor.edge?.current ?? 0 })} title={t('Push the Limit: +Edge in dice, rule of six, no limit')} />}{gm && <Toggle value={secret} onChange={setSecret} label={t('Secret')} title={t('Roll visible to the GM only')} />}
    </div>
    {dialog && actor && <RollDialog key={dialog._k} game={game} actor={actor} preset={dialog} onClose={() => setDialog(null)} />}
  </div>;
}

const helpText = () => t('Commands: /r 12 (roll 12 dice) · /r 12 l4 (limit 4) · /r 12 ! (Edge) · /w name message (whisper) · /help');

export default function LogDock({ game }: GameProps) {
  const gm = isGM(game);
  const log = game.log || [];
  const prefs = useMemo(loadPrefs, []);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState(prefs.filter || 'all');
  const [text, setText] = useState('');
  const [to, setTo] = useState('');
  const [as, setAs] = useState('');
  const [showRoller, setShowRoller] = useState(prefs.roller !== false);
  const myActors = (game.me.characterIds || []).map((id) => game.actors?.[id]).filter((a): a is Actor => !!a && 'attributes' in a && !!a.attributes);
  const actorOptions: Actor[] = gm
    ? (Object.values(game.actors || {}) as Actor[]).filter((a) => !a.retired) // GM view: full sheets.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, getLang(), { numeric: true }) : a.type === 'pc' ? -1 : 1))
    : myActors;
  const [rollActorId, setRollActorId] = useState(gm ? '' : myActors[0]?.id || '');
  const effectiveRollActor = actorOptions.some((a) => a.id === rollActorId) ? rollActorId : gm ? '' : myActors[0]?.id || '';

  // « Player » (GM): the characters' own state switches (wireless, PAN, connection, gear on / off), kept out of « All ».
  const filter_ = filter === 'player' && !gm ? 'all' : filter;
  const filtered = log.filter((e) => (filter_ === 'player' ? e.category === 'player' : e.category === 'player' ? false
    : filter_ === 'rolls' ? e.kind === 'roll' : filter_ === 'chat' ? e.kind === 'chat' || e.kind === 'whisper' : true));
  // Only the last entries are in the page (#170); « Show older » adds a page at a time. The filter applies first.
  const [shown, setShown] = useState(LOG_PAGE);
  const entries = filtered.length > shown ? filtered.slice(-shown) : filtered;
  const older = filtered.length - entries.length;
  const lastId = entries.length ? entries[entries.length - 1].id : '';
  // Keep the entries in view still when older ones are added above them.
  const keepFromBottom = useRef<number | null>(null);
  const showOlder = () => {
    const el = listRef.current;
    keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
    setShown((x) => x + LOG_PAGE);
  };
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && keepFromBottom.current !== null) el.scrollTop = el.scrollHeight - keepFromBottom.current;
    keepFromBottom.current = null;
  }, [shown]);

  // A line asked for from elsewhere (command palette: setUI({ logFocus: { id, nonce } })): every kind shown, enough
  // pages loaded to hold it, scrolled to and flashed.
  const logFocus = useUI().logFocus as { id: string; nonce: number } | null | undefined;
  const focusId = useRef<string | null>(null);
  const applyFocus = () => {
    const id = focusId.current;
    focusId.current = null;
    const idx = id ? log.findIndex((e) => e.id === id) : -1;
    if (!id || idx < 0) return;
    const fromEnd = log.length - idx;
    setShown((x) => Math.max(x, Math.ceil(fromEnd / LOG_PAGE) * LOG_PAGE));
    flashWhenReady('.ld-entry' + attrSel('data-log-id', id));
  };
  useEffect(() => {
    if (!logFocus) return;
    setUI({ logFocus: null });
    focusId.current = logFocus.id;
    const want = log.find((e) => e.id === logFocus.id)?.category === 'player' ? 'player' : 'all';
    if (filter !== want) setFilter(want); // the filter effect below applies it
    else applyFocus();
  }, [logFocus?.nonce]);
  useEffect(() => {
    setShown(LOG_PAGE);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (focusId.current) applyFocus();
  }, [filter]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
      setUnread(0);
    } else setUnread((u) => u + 1);
  }, [lastId]);
  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (atBottom.current && unread) setUnread(0);
  };
  const toBottom = () => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setUnread(0);
  };

  const users = Object.values(game.users || {}).filter((u) => u.id !== game.me.id);
  const whisperOptions = [{ value: '', label: t('Everyone') }, ...(gm ? [] : [{ value: 'gm', label: t('GM (whisper)') }]), ...users.map((u) => ({ value: u.id, label: `→ ${userLabel(game, u.id)}` }))];
  const speakerOptions = gm
    ? [{ value: '', label: t('GM') }, ...(Object.values(game.actors || {}) as Actor[]).filter((a) => !a.retired).map((a) => ({ value: a.id, label: a.name }))]
    : myActors.length > 1
      ? myActors.map((a) => ({ value: a.id, label: a.name }))
      : [];

  const findTarget = (name: string): string | null => {
    const n = name.toLowerCase();
    if (['mj', 'gm', 'meneur'].includes(n)) return 'gm';
    const u = users.find((x) => x.name.toLowerCase() === n) || users.find((x) => x.name.toLowerCase().startsWith(n));
    if (u) return u.id;
    const byChar = users.find((x) => (x.characterIds || []).some((id) => game.actors?.[id]?.name?.toLowerCase().startsWith(n)));
    return byChar ? byChar.id : null;
  };

  const submit = async () => {
    const msg = text.trim();
    if (!msg) return;
    try {
      if (/^\/(aide|help|\?)$/i.test(msg)) {
        toast(helpText(), 'info', 8000);
      } else if (/^\/r(oll)?\b/i.test(msg)) {
        const tokens = msg.replace(/^\/r(oll)?/i, '').trim().split(/\s+/).filter(Boolean);
        let pool: number | null = null;
        let limit: number | null = null;
        let explode = false;
        const label: string[] = [];
        for (const tok of tokens) {
          if (pool === null && /^\d+$/.test(tok)) pool = Number(tok);
          else if (/^(l|lim|limite)?\[?(\d+)\]?$/i.test(tok) && /^(l|lim|limite|\[)/i.test(tok)) limit = Number(tok.match(/\d+/)?.[0]);
          else if (tok === '!' || /^(chance|edge)$/i.test(tok)) explode = true;
          else label.push(tok);
        }
        if (!pool) return toast(t('Give a number of dice: /r 12'), 'warn');
        const actorId = effectiveRollActor || undefined;
        if (explode && !actorId) return toast(t('Choose a character to use Edge'), 'warn');
        await send('dice/roll', { pool, limit, explode, actorId, label: label.join(' ') || `${pool} dé${pool > 1 ? 's' : ''}` }); // stored French label, shown with rollLabel()
      } else if (/^\/(w|whisper|chuchote)\s+/i.test(msg)) {
        const m = msg.match(/^\/\w+\s+(\S+)\s+([\s\S]+)$/);
        if (!m) return toast(t('Format: /w name message'), 'warn');
        const target = findTarget(m[1]);
        if (!target) return toast(t('Nobody is called “{name}”', { name: m[1] }), 'warn');
        await send('chat/send', { text: m[2], to: [target], as: as || undefined });
      } else if (msg.startsWith('/')) {
        return toast(t('Unknown command. {help}', { help: helpText() }), 'warn', 6000);
      } else {
        await send('chat/send', { text: msg, to: to ? [to] : undefined, as: as || undefined });
      }
      setText('');
      toBottom();
    } catch {
      /* toast shown by send() */
    }
  };

  const setF = (f: string) => {
    setFilter(f);
    savePrefs({ ...loadPrefs(), filter: f });
  };
  const toggleRoller = () => {
    setShowRoller(!showRoller);
    savePrefs({ ...loadPrefs(), roller: !showRoller });
  };
  const clearAll = async () => {
    if (await confirmAction(t('Clear the whole log for everyone?'))) send('log/clear').catch(() => {});
  };

  return <div className="ld">
    <div className="ld-bar">
      {[['all', tk('everything::All')], ['rolls', tk('Rolls')], ['chat', tk('Messages')], ...(gm ? [['player', tk('logfilter::Player')]] : [])].map(([id, l]) => <button key={id} type="button" className={'ld-filter' + (filter_ === id ? ' on' : '') + (id === 'player' ? ' ld-filter-player' : '')} title={id === 'player' ? t('Characters’ own switches (wireless, PAN, Matrix connection, gear on / off). GM only, not in « All ».') : undefined} onClick={() => setF(id)}>{t(l)}</button>)}
      <span className="grow" />
      <Dice3dPicker />
      <RollDramaPicker />
      {gm && <IconButton icon="⌫" title={t('Clear the log')} onClick={clearAll} />}
    </div>
    <div className="ld-listwrap">
      <div className="ld-list" ref={listRef} onScroll={onScroll}>
        {older > 0 && <button type="button" className="ld-older" onClick={showOlder}>{tn(older, 'Show older (1 more)', 'Show older ({n} more)')}</button>}
        {entries.length ? entries.map((e) => <LogEntry key={e.id} e={e} game={game} gm={gm} />) : <div className="empty">{t('The log is empty. Roll some dice or write a message.')}</div>}
      </div>
      {unread > 0 && <button type="button" className="ld-unread" onClick={toBottom}>{tn(unread, '{n} new ↓', 'pl::{n} new ↓')}</button>}
    </div>
    <div className="ld-composer">
      <button type="button" className="ld-roller-toggle" onClick={toggleRoller}>{showRoller ? '▾' : '▸'}{' '}{t('Dice roller')}</button>
      {showRoller && <DiceRoller game={game} gm={gm} actorId={effectiveRollActor} setActorId={setRollActorId} actorOptions={actorOptions} />}
      <div className="row ld-chat-opts">
        <select className="input" value={to} onChange={(e) => setTo(e.target.value)} title={t('Recipient')}>
          {whisperOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {speakerOptions.length > 0 && <select className="input" value={as} onChange={(e) => setAs(e.target.value)} title={t('Speak as')}>
          {speakerOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>}
      </div>
      <form className="row ld-input" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input className={'input' + (to ? ' whisper' : '')} value={text} maxLength={2000} placeholder={to ? t('Private message…') : t('Message, /r 12, /w name…')} onChange={(e) => setText(e.target.value)} />
        <Button variant="primary" type="submit" disabled={!text.trim()}>➤</Button>
      </form>
    </div>
  </div>;
}
