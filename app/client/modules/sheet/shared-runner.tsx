// Shared runners (server/modules/11-shared-runners.ts, docs/modules/shared-runners.md): one runner at several tables.
//   <SharedRunnerBar game actor /> — sheet: « Play at another table », then the link's state, Sync, Undo, Unlink
//   <BringRunner game />           — « Bring a runner » with a code (player: My sheet, GM: Characters), pending requests
//   <SharedRequestsPanel game />   — GM, Characters page: players' requests, approve / deny
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Button, Select, TextInput, confirmAction, copyText } from '../../lib/ui.tsx';
import { send, type GameView } from '../../lib/net.ts';
import { openSheet, toast } from '../../lib/ui-store.ts';
import { t, tn, tk, tIfKnown, attrLabel, skillLabel, skillGroupLabel, fmtNuyen, fmtDate } from '../../lib/i18n.ts';
import { ADDITIVE_KEYS, type MergeConflict, type MergeEntry, type MergeSide } from '/shared/runner-merge.ts';
import { localChanges } from '/shared/runner-sync.ts';
import { Overlay, itemLabel } from './common.tsx';
import type { Actor, SharedSyncPreview } from '../../../shared/types.ts';
import './shared-runner.css';

type Picks = Record<string, MergeSide>;
const isGm = (game: GameView) => game.me.role === 'gm';
/** The demo table keeps to itself (the server refuses these actions there). */
const off = (game: GameView) => !!game.config?.table?.demo;

// ---- What a difference is called ----

const SECTIONS: Record<string, string> = {
  attributes: tk('Attributes'), skills: tk('Skills'), skillGroups: tk('Skill groups'), knowledge: tk('Knowledge skills'), qualities: tk('Qualities'),
  powers: tk('Powers'), spells: tk('Spells'), complexForms: tk('Complex forms'), martialArts: tk('Martial arts'), weapons: tk('Weapons'), armor: tk('Armor'),
  augmentations: tk('Augmentations'), gear: tk('Gear'), containers: tk('Containers'), vehicles: tk('Vehicles'), contacts: tk('Contacts'), sins: tk('SINs'),
  lifestyles: tk('Lifestyles'), karma: tk('Karma'), karmaTotal: tk('Career karma'), nuyen: tk('Nuyen'), streetCred: tk('Street Cred'),
  notoriety: tk('Notoriety'), publicAwareness: tk('Public Awareness'), name: tk('Name'), portrait: tk('Portrait'), bio: tk('Biography'), notes: tk('Notes'),
  concept: tk('Concept'), metatype: tk('Metatype'), metavariant: tk('Metavariant'), color: tk('Color'), age: tk('Age'), gender: tk('Gender'), realName: tk('Real name'),
  magic: tk('Magic'), matrix: tk('Matrix device'), augmented: tk('Augmented attributes'), initiative: tk('Initiative'), bankPrimary: tk('Default account'),
};
const FIELDS: Record<string, string> = {
  rating: tk('Rating'), loyalty: tk('Loyalty'), connection: tk('Connection'), qty: tk('Quantity'), notes: tk('Notes'), name: tk('Name'), role: tk('Role'),
  location: tk('Where it is kept'), equipped: tk('Ready or worn'), accessories: tk('Accessories'), mods: tk('Modifications'), spec: tk('Specialization'),
  monthsPaid: tk('Months paid'), licenses: tk('Licenses'), burned: tk('Burned'), grade: tk('Grade'), programs: tk('Programs'), qualities: tk('Options'),
};
/** A field the table above does not name: « wirelessOff » → « wireless off ». */
const plain = (k: string) => tIfKnown(k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
const unescape = (s: string) => s.replace(/%2E/g, '.').replace(/%25/g, '%');

/** An item of the sheet, in the user's language (`name`: as the server names it, when the item is not on this copy). */
function itemName(actor: Actor, list: string, id: string, name: string, side?: unknown): string {
  if (list === 'attributes') return attrLabel(id);
  if (list === 'skillGroups') return skillGroupLabel(id);
  const found = ((actor as unknown as Record<string, unknown>)[list] as Array<{ id: string; name: string }> | undefined)?.find?.((x) => x.id === id) || (side as { id: string; name: string } | undefined);
  if (list === 'skills') return skillLabel(found || id);
  return itemLabel(found) || name;
}

/** « Contacts › Dante › Loyalty ». */
function entryLabel(actor: Actor, e: MergeEntry): string {
  const path = e.path.split('.').map(unescape);
  const [list] = path;
  const parts = [t(SECTIONS[list] || '') || plain(list)];
  if (path.length > 1) {
    const whole = path.length === 2 ? e.incoming || e.local || e.base : undefined;
    const keyed = Array.isArray((actor as unknown as Record<string, unknown>)[list]) || list === 'attributes' || list === 'augmented';
    parts.push(keyed ? itemName(actor, list === 'augmented' ? 'attributes' : list, path[1], e.label[1] || path[1], whole && typeof whole === 'object' ? whole : undefined) : FIELDS[path[1]] ? t(FIELDS[path[1]]) : plain(path[1]));
  }
  for (const l of e.label.slice(2)) parts.push(FIELDS[l] ? t(FIELDS[l]) : plain(l));
  return parts.join(' › ');
}

const isItem = (v: unknown): v is { id: string; name?: string } => !!v && typeof v === 'object' && !Array.isArray(v) && 'id' in v;

/** One side's value, as text. `other`: what the other side holds (a removed item says so). */
function valueText(path: string, v: unknown, other?: unknown): string {
  if (v === undefined || v === null || v === '') return isItem(other) ? t('Removed') : t('Empty');
  if (path === 'nuyen') return fmtNuyen(Number(v));
  if (path === 'portrait') return t('An image');
  if (typeof v === 'boolean') return v ? t('Yes') : t('No');
  if (isItem(v)) return t('Kept, with changes');
  if (Array.isArray(v)) return v.length ? v.map((x) => (x && typeof x === 'object' ? itemLabel(x) || '…' : String(x))).join(', ') : t('Empty');
  if (typeof v === 'object') return Object.entries(v as object).map(([k, x]) => `${plain(k)}: ${x && typeof x === 'object' ? '…' : String(x)}`).join(', ');
  return tIfKnown(String(v));
}

/** One change taken or sent, on one line. */
function ChangeLine({ actor, e }: { actor: Actor; e: MergeEntry }) {
  const label = entryLabel(actor, e);
  const from = e.base;
  const to = e.incoming;
  if (isItem(to) && from === undefined) return <li><b>+</b> {label}</li>;
  if (to === undefined && isItem(from)) return <li><b>−</b> {label}</li>;
  if (typeof to === 'number' && (ADDITIVE_KEYS.includes(e.path) || /^gear\.[^.]+\.qty$/.test(e.path))) {
    const d = to - (Number(from) || 0);
    return <li>{label} <b>{d > 0 ? '+' : '−'}{e.path === 'nuyen' ? fmtNuyen(Math.abs(d)) : Math.abs(d)}</b></li>;
  }
  const a = valueText(e.path, from), b = valueText(e.path, to);
  if (a.length + b.length > 90 || e.path === 'portrait') return <li title={b.slice(0, 600)}>{label} <span className="muted">{t('changed')}</span></li>;
  return <li>{label} <span className="muted">{a} → </span><b>{b}</b></li>;
}

function Changes({ title, actor, list, lines }: { title: string; actor: Actor; list: MergeEntry[]; lines: number }) {
  return (
    <section>
      <h3>{title}</h3>
      {list.length || lines ? (
        <ul className="shr-list small">
          {list.map((e) => <ChangeLine actor={actor} e={e} key={e.path} />)}
          {lines > 0 && <li>{tn(lines, '{n} history entry', '{n} history entries')}</li>}
        </ul>
      ) : (
        <p className="muted small">{t('Nothing new.')}</p>
      )}
    </section>
  );
}

function ConflictRow({ actor, c, pick, onPick }: { actor: Actor; c: MergeConflict; pick?: MergeSide; onPick: (s: MergeSide) => void }) {
  const side = (s: MergeSide, title: string, v: unknown, other: unknown) => (
    <label className={'shr-side' + (pick === s ? ' on' : '')}>
      <input type="radio" name={`shr-${c.path}`} checked={pick === s} onChange={() => onPick(s)} />
      <span>
        <small>{title}</small>
        <span className="shr-text">{valueText(c.path, v, other)}</span>
      </span>
    </label>
  );
  return (
    <fieldset className={'shr-conflict' + (pick ? '' : ' open')}>
      <legend>{entryLabel(actor, c)}</legend>
      <div className="shr-sides">
        {side('local', t('At this table'), c.local, c.incoming)}
        {side('incoming', t('At the other table'), c.incoming, c.local)}
      </div>
    </fieldset>
  );
}

// ---- Dialogs ----

/** On the page itself: inside « My sheet », the dock would cover it. */
const Window = (props: ComponentProps<typeof Overlay>) => createPortal(<Overlay {...props} />, document.body);

function SyncDialog({ game, actor, onClose }: { game: GameView; actor: Actor; onClose: () => void }) {
  const [p, setP] = useState<SharedSyncPreview | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const link = game.sharedRunners?.[actor.id];
  const latest = link?.latest;
  // Asked again when a side is picked (karma after the sync) and when this sheet or the shared one changes meanwhile.
  const sheet = JSON.stringify(actor);
  useEffect(() => {
    const n = ++asked.current;
    send<SharedSyncPreview>('shared/preview', { actorId: actor.id, picks }, { silent: true }).then(
      (r) => { if (n === asked.current) { setP(r); setFailed(''); } },
      (err) => { if (n === asked.current) setFailed((err as Error).message); },
    );
  }, [actor.id, picks, latest, sheet]);

  const left = p ? p.conflicts.filter((c) => !picks[c.path]).length : 0;
  const all = (s: MergeSide) => setPicks(Object.fromEntries(p!.conflicts.map((c) => [c.path, s])));
  const nothing = !!p && !p.taken.length && !p.sent.length && !p.conflicts.length && !p.history.taken && !p.history.sent;
  // Already the same: a sync would only forget the one that can be undone.
  const idle = nothing && link?.version === latest;
  const go = async () => {
    setBusy(true);
    try {
      await send('shared/sync', { actorId: actor.id, version: p!.version, picks });
      toast(t('{name} is in sync', { name: actor.name }), 'success');
      onClose();
    } catch {
      setBusy(false); // the error is shown by send(); the preview refreshes with the view
    }
  };
  return (
    <Window
      title={t('Sync {name}', { name: actor.name })}
      onClose={onClose}
      width={640}
      actions={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!p || !!failed || busy || left > 0 || idle} onClick={go}>{busy ? t('Syncing…') : t('Sync')}</Button>
        </>
      }
    >
      <div className="shr-body">
        {failed && <p className="error">{failed}</p>}
        {!p && !failed && <p className="muted">{t('Comparing…')}</p>}
        {p && nothing && <p>{t('This copy is already up to date.')}</p>}
        {p && p.noBase && p.conflicts.length > 0 && (
          <p className="shr-warn small">{t('These two copies have no common version to compare with, so every difference is listed below. Karma and nuyen do not add up this time: choose the right total.')}</p>
        )}
        {p && p.conflicts.length > 0 && (
          <section>
            <h3>{t('Changed at both tables: choose which to keep')} {left > 0 && <Badge color="amber">{t('{n} left', { n: left })}</Badge>}</h3>
            {p.conflicts.length > 1 && (
              <div className="row wrap gap-s" style={{ marginBottom: 8 }}>
                <Button small variant="ghost" onClick={() => all('local')}>{t('Keep all from this table')}</Button>
                <Button small variant="ghost" onClick={() => all('incoming')}>{t('Take all from the other table')}</Button>
              </div>
            )}
            {p.conflicts.map((c) => <ConflictRow actor={actor} c={c} pick={picks[c.path]} onPick={(s) => setPicks({ ...picks, [c.path]: s })} key={c.path} />)}
          </section>
        )}
        {p && !nothing && (
          <>
            <Changes title={t('Comes from the other tables')} actor={actor} list={p.taken} lines={p.history.taken} />
            {!p.noBase && <Changes title={t('Goes to the other tables')} actor={actor} list={p.sent} lines={p.history.sent} />}
            {p.twice.length > 0 && (
              <p className="shr-warn small">
                {t('Raised to the same rating at both tables: {names}. It counts once, but both tables spent the karma. Ask the GM for a refund if you want one.', { names: p.twice.map(([l, id]) => itemName(actor, l, id, id)).join(', ') })}
              </p>
            )}
            {p.after.nuyen < 0 && <p className="shr-warn small">{t('Both tables spent the same money: {name} will be in debt.', { name: actor.name })}</p>}
            <p>{t('After the sync: karma {k} / {total}, {nuyen}', { k: p.after.karma, total: p.after.karmaTotal, nuyen: fmtNuyen(p.after.nuyen) })}</p>
            <p className="faint small">{t('Damage, current Edge, GM notes and training stay with each table.')}</p>
          </>
        )}
      </div>
    </Window>
  );
}

function CodeDialog({ name, code, until, onClose }: { name: string; code: string; until: number; onClose: () => void }) {
  return (
    <Window title={t('Play {name} at another table', { name })} onClose={onClose} width={480}>
      <div className="shr-body">
        <div className="shr-code">
          <code>{code}</code>
          <Button onClick={async () => toast((await copyText(code)) ? t('Copied') : t('Copy failed'), 'info')}>{t('Copy')}</Button>
        </div>
        <p>{t('At the other table, use « Bring a runner » and enter this code. Its GM approves, and {name} arrives there as a linked copy.', { name })}</p>
        <p className="muted small">{t('The code works once, until {date}. The other table must be on this server.', { date: fmtDate(until) })}</p>
      </div>
    </Window>
  );
}

/** The sheet's owner and the GM: the link to other tables. `children`: other buttons of the same bar. */
export function SharedRunnerBar({ game, actor, children }: { game: GameView; actor: Actor; children?: ReactNode }) {
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [sync, setSync] = useState(false);
  if (off(game) || actor.spirit || actor.type !== 'pc') return children ? <div className="shr-bar">{children}</div> : null;
  const link = game.sharedRunners?.[actor.id];
  const share = () =>
    send<{ code: string; until: number }>('shared/share', { actorId: actor.id }).then((r) => setDialog(<CodeDialog name={actor.name} {...r} onClose={() => setDialog(null)} />), () => {});
  const undo = async () => {
    if (await confirmAction(t('Undo the last sync of {name}? What it brought is removed; what happened at this table since stays.', { name: actor.name }))) send('shared/undo', { actorId: actor.id }).then(() => toast(t('Sync undone'), 'success'), () => {});
  };
  const unlink = async () => {
    if (await confirmAction(t('Unlink {name}? This copy stays as it is, but no longer syncs with the other tables.', { name: actor.name }))) send('shared/unlink', { actorId: actor.id }).catch(() => {});
  };
  const behind = !!link && link.version < link.latest;
  const alone = !!link && !link.tables.length;
  return (
    <div className="shr-bar">
      {!link && <Button small variant="ghost" onClick={share} title={t('A linked copy at another table of this server: each table plays its own, and you sync them')}>{t('Play at another table')}</Button>}
      {link && (
        <>
          <Badge color={alone ? 'dim' : 'cyan'}>{alone ? t('Shared, at no other table yet') : t('Linked: {tables}', { tables: link.tables.join(', ') })}</Badge>
          {behind && <Badge color="amber">{t('Changes at another table')}</Badge>}
          {!behind && !alone && localChanges(actor) && <Badge>{t('Changes to send')}</Badge>}
          {(!alone || behind) && <Button small variant={behind ? 'primary' : 'default'} onClick={() => setSync(true)}>{t('Sync…')}</Button>}
          {link.canUndo && <Button small variant="ghost" onClick={undo}>{t('Undo the last sync')}</Button>}
          <Button small variant="ghost" onClick={share}>{t('Link code')}</Button>
          <Button small variant="ghost" onClick={unlink}>{t('Unlink')}</Button>
        </>
      )}
      {children}
      {dialog}
      {sync && link && <SyncDialog game={game} actor={actor} onClose={() => setSync(false)} />}
    </div>
  );
}

/** « Bring a runner » with a link code. Players also see their requests waiting for the GM. */
export function BringRunner({ game }: { game: GameView }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  if (off(game)) return null;
  const gm = isGm(game);
  const waiting = gm ? [] : game.sharedRequests || [];
  const close = () => { setOpen(false); setCode(''); setBusy(false); };
  const go = async () => {
    setBusy(true);
    try {
      const r = await send<{ actorId?: string }>('shared/bring', { code, userId: userId || undefined });
      close();
      if (r.actorId) openSheet(r.actorId);
      else toast(t('Sent to the GM for approval'), 'success');
    } catch {
      setBusy(false);
    }
  };
  return (
    <>
      {waiting.map((r) => (
        <span className="row gap-s" key={r.id}>
          <Badge color="amber">{t('{name}: awaiting the GM', { name: r.name })}</Badge>
          <Button small variant="ghost" onClick={() => send('shared/bringCancel', { requestId: r.id }).catch(() => {})}>{t('Cancel request')}</Button>
        </span>
      ))}
      <Button variant="ghost" small={!gm} onClick={() => setOpen(true)} title={t('A runner played at another table of this server, with its link code')}>{t('Bring a runner')}</Button>
      {open && (
        <Window
          title={t('Bring a runner from another table')}
          onClose={close}
          width={460}
          actions={
            <>
              <Button onClick={close}>{t('Cancel')}</Button>
              <Button variant="primary" disabled={busy || code.replace(/[^a-z0-9]/gi, '').length !== 10} onClick={go}>{gm ? t('Bring') : t('Send to the GM')}</Button>
            </>
          }
        >
          <div className="shr-body">
            <p className="small">{t('On the runner’s sheet at the other table, « Play at another table » gives a code.')}</p>
            <label className="field">
              <span>{t('Link code')}</span>
              <TextInput live value={code} onChange={setCode} placeholder="ABCDE-FGHJK" autoFocus maxLength={20} />
            </label>
            {gm && (
              <label className="field">
                <span>{t('Player')}</span>
                <Select value={userId} onChange={setUserId} options={[{ value: '', label: t('— nobody yet —') }, ...Object.values(game.users || {}).map((u) => ({ value: u.id, label: u.name }))]} />
              </label>
            )}
          </div>
        </Window>
      )}
    </>
  );
}

/** GM, Characters page: runners players want to bring. */
export function SharedRequestsPanel({ game }: { game: GameView }) {
  const list = game.sharedRequests || [];
  if (!list.length) return null;
  const resolve = (requestId: string, name: string, approve: boolean) =>
    send('shared/bringResolve', { requestId, approve }).then(() => toast(approve ? t('{name} joins this table', { name }) : t('Request denied'), approve ? 'success' : 'info'), () => {});
  return (
    <section className="panel sh-runner-requests">
      <header className="panel-head"><h3>{t('Runners from other tables awaiting approval')}</h3></header>
      {list.map((r) => (
        <div className="sh-runner-req" key={r.id}>
          <div className="grow">
            <b>{r.name}</b>
            <span className="muted small"> · {[r.userName, r.from ? t('from « {table} »', { table: r.from }) : '', fmtDate(r.ts)].filter(Boolean).join(' · ')}</span>
          </div>
          <div className="row gap-s">
            <Button small variant="primary" onClick={() => resolve(r.id, r.name, true)}>{t('Approve')}</Button>
            <Button small variant="danger" onClick={() => resolve(r.id, r.name, false)}>{t('Deny')}</Button>
          </div>
        </div>
      ))}
    </section>
  );
}
