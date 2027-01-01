// App shell: table picker (/), admin page (/admin), setup wizard (/setup), and for a table (/t/<slug>/): login screen, header + main tabs,
// main area (multi-view workspace: modules/core/Workspace.tsx), right dock, sheet modal, toasts, global components;
// /t/<slug>/?pane=<tab> is a pop-out window showing one tab; /t/<slug>/?display=<token> is a read-only table display
// (modules/display/, docs/modules/display.md). Dictionaries are loaded before the first render (no French
// flash in an English session); a language switch re-renders the whole tree (see docs/i18n.md).
import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Badge, Modal, Tabs, LangSwitch } from './lib/ui.tsx';
import { connect, getToken, setToken, setPlayedCharacter, useGame, useConnected, logout, api, send, TABLE, DISPLAY_TOKEN, type GameProps } from './lib/net.ts';
import { useUI, getUI, setUI, toast, useLang, setMainTabGuard } from './lib/ui-store.ts';
import { t, tn, errorText, getLang, setLang, isLang, storedLang, storeLang, browserLang, expectUserLang, loadDictionaries } from './lib/i18n.ts';
import { mainTabs, dockTabs, paneTabs, SheetView, globalComponents, popoutGlobalComponents } from './modules/registry.ts';
import { TopTabs, SplitButton, Workspace, DockGrip, DockPopButton, DockOutButton, useDockWidth, useNarrow } from './modules/core/Workspace.tsx';
import { PhoneNav } from './modules/core/PhoneNav.tsx';
import { CommandPalette, PaletteButton } from './modules/core/CommandPalette.tsx';
import { ClockChip } from './modules/clock/Clock.tsx';
import { OnboardingHost, GettingStartedButton, openHelp } from './modules/core/Onboarding.tsx';
import { POPOUT_TAB, DOCK_PANE, useLayout, usePoppedOut, putBack, sendUI } from './lib/layout-store.ts';
import DisplayApp from './modules/display/DisplayShell.tsx';
import type { GameView, InviteInfo } from '../shared/types.ts';

import './modules/admin/admin.css'; // table picker + admin page + login extras
import './modules/core/core.css'; // language switch, translation tools

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------
// Guarded storage access: blocked site storage must not blank the page or fail a successful login.
const lsGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string): boolean => {
  try {
    localStorage.setItem(k, v);
    return true;
  } catch {
    return false;
  }
};

interface LobbyPc {
  id: string;
  name: string;
  player?: string;
  claimedBy?: string | null;
}
interface Lobby {
  campaignName?: string;
  table?: { lang?: string; demo?: boolean };
  pcs: LobbyPc[];
}
type LobbyReply = { ok: boolean; data: Lobby & { error?: string; errorKey?: string } } | null;

// Lobby of this table ({ campaignName, table: { lang… }, pcs }): fetched once at boot (initial language) and
// reused by the first login screen; later login screens fetch it again (fresh claimed-by list).
const fetchLobby = (): Promise<LobbyReply> =>
  fetch(`/api/lobby?table=${encodeURIComponent(TABLE || '')}`)
    .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
    .catch(() => null);
let bootLobby: Promise<LobbyReply> | null = TABLE ? fetchLobby() : null;
const takeLobby = () => {
  const p = bootLobby || fetchLobby();
  bootLobby = null;
  return p;
};

/** Token of an invitation link (/t/<slug>/?invite=<token>): the login opens with its name and character filled in. */
const INVITE: string | null = TABLE ? new URLSearchParams(location.search).get('invite') : null;
/** Drop ?invite= from the address bar (after use, or when it can't be used). */
const forgetInviteParam = () => {
  try {
    const u = new URL(location.href);
    u.searchParams.delete('invite');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch {}
};

/** Language switch before login: remembered in this browser, sent with the login. */
function pickLangLoggedOut(l: string) {
  storeLang(l);
  setLang(l);
}
/** Language switch of a logged-in user: applied at once, stored on the server (game.me.lang) and in this browser. */
function pickLangLoggedIn(l: string) {
  storeLang(l);
  expectUserLang(l);
  setLang(l);
  send('users/setLang', { lang: l }, { silent: true }).catch(() => {});
}

function Login({ onDone }: { onDone: () => void }) {
  const lang = useLang();
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [mode, setMode] = useState<'player' | 'gm'>('player');
  const [name, setName] = useState(lsGet('sr.lastName') || '');
  const [pin, setPin] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [closed, setClosed] = useState<string | null>(null); // table unknown / archived: no login form
  const demo = !!lobby?.table?.demo; // public demo table: no GM password, no PIN, PCs can be shared
  // Invitation link: what it fills in, or why it can't be used (the normal login stays available).
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [inviteErr, setInviteErr] = useState('');
  useEffect(() => {
    if (!INVITE) return;
    fetch(`/api/invite?table=${encodeURIComponent(TABLE || '')}&token=${encodeURIComponent(INVITE)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          const why = errorText(data, 'Invitation not found: ask the GM for a new link');
          forgetInviteParam();
          // Already logged in on this browser: say why and go back to the table.
          if (getToken()) {
            toast(why, 'warn');
            onDone();
          } else setInviteErr(why);
          return;
        }
        const info = data as InviteInfo;
        setInvite(info);
        setMode('player');
        if (info.name) setName(info.name);
        if (info.characterId) setCharacterId(info.characterId);
      })
      .catch(() => setInviteErr(t('Server unreachable')));
  }, []);

  useEffect(() => {
    takeLobby().then((r) => {
      if (!r) return setErr(t('Server unreachable'));
      if (!r.ok) return setClosed(errorText(r.data, 'Table not found'));
      setLobby(r.data);
      if (r.data.campaignName) document.title = t('{name} — Shadowrun', { name: r.data.campaignName });
    });
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const chosen = storedLang(); // only an explicit choice is saved on the account; otherwise the table's language applies
      const body: Record<string, unknown> =
        mode === 'gm' ? { role: 'gm', password, table: TABLE } : { role: 'player', name, pin: demo ? '' : pin, characterId, table: TABLE };
      if (chosen) body.lang = chosen;
      if (mode === 'player' && invite && INVITE) body.invite = INVITE;
      const res = await api<{ token: string }>('/api/login', { method: 'POST', body });
      if (INVITE) forgetInviteParam();
      if (mode === 'player') lsSet('sr.lastName', name);
      setPlayedCharacter(mode === 'player' ? characterId : '');
      if (!setToken(res.token)) toast(t('Browser storage is blocked: your session will not survive a reload'), 'warn');
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const langSwitch = <LangSwitch className="login-lang" value={lang} onChange={pickLangLoggedOut} />;

  if (closed) {
    return (
      <div className="login">
        <div className="login-card">
          {langSwitch}
          <div className="login-logo">
            <div className="logo-mark"></div>
            <div>
              <h1>Shadowrun</h1>
              <div className="muted">{t('Table “{slug}”', { slug: TABLE })}</div>
            </div>
          </div>
          <div className="error">{closed}</div>
          <a className="btn btn-primary" href="/?choisir">
            {t('See available tables')}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        {langSwitch}
        <div className="login-logo">
          <div className="logo-mark"></div>
          <div>
            <h1>{lobby?.campaignName || 'Shadowrun'}</h1>
            <div className="muted">{t('Shadowrun 5E — Seattle, 2080')}</div>
          </div>
        </div>
        {demo && (
          <div className="demo-banner">
            <strong>{t('Public demo table')}</strong>
            <span>
              {t(
                'Join as GM or as a player, no password needed. Everything here is visible to other visitors and wiped at the next reset (every night, and after 30 minutes with nobody connected).'
              )}
            </span>
            <span className="muted small">{t('Tip: open the table in a private window to play the players’ side at the same time.')}</span>
          </div>
        )}
        {invite && (
          <div className="login-invite">
            <strong>{invite.characterName ? t('You are invited to play {character}', { character: invite.characterName }) : t('You are invited to this table')}</strong>
            <span className="muted small">{demo ? null : t('Check your name and choose a PIN: it protects your access next time.')}</span>
          </div>
        )}
        {inviteErr && <div className="error">{inviteErr}</div>}
        <Tabs
          tabs={[
            { id: 'player', label: t('Player') },
            { id: 'gm', label: t('Gamemaster') },
          ]}
          value={mode}
          onChange={setMode}
        />
        {mode === 'gm' ? (
          demo ? (
            <div className="muted">{t('No password on the demo: enter straight away as GM.')}</div>
          ) : (
            <label className="field">
              <span className="field-label">{t('GM password')}</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </label>
          )
        ) : (
          <>
            <label className="field">
              <span className="field-label">{t('Your name')}</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Baptiste')} autoFocus />
            </label>
            {!demo && (
              <label className="field">
                <span className="field-label">{t('PIN code (optional, protects your access)')}</span>
                <input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
              </label>
            )}
            <div className="field">
              <span className="field-label">{t('Your character')}</span>
              <div className="pc-pick">
                {(lobby?.pcs || []).filter((pc) => !invite?.characterId || pc.id === invite.characterId).map((pc) => (
                  <button
                    key={pc.id}
                    type="button"
                    className={'pc-choice' + (characterId === pc.id ? ' active' : '')}
                    disabled={!demo && !!pc.claimedBy && pc.claimedBy.toLowerCase() !== name.trim().toLowerCase()}
                    onClick={() => !invite?.characterId && setCharacterId(characterId === pc.id ? '' : pc.id)}
                  >
                    <strong>{pc.name}</strong>
                    <span className="muted">{pc.claimedBy ? t('played by {name}', { name: pc.claimedBy }) : pc.player || t('available')}</span>
                  </button>
                ))}
                {lobby && !lobby.pcs.length && <div className="muted">{t('No characters yet — the GM can assign you one.')}</div>}
              </div>
            </div>
          </>
        )}
        {err && <div className="error">{err}</div>}
        <Button variant="primary" type="submit">
          {t('Join the game')}
        </Button>
        <a className="login-switch muted small" href="/?choisir">
          {t('← Change table')}
        </a>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main shell
// ---------------------------------------------------------------------------
function Shell() {
  const game = useGame();
  const ui = useUI();
  const online = useConnected();
  const lang = useLang();
  const tableName = game?.config?.campaignName;
  useEffect(() => {
    if (tableName) document.title = t('{name} — Shadowrun', { name: tableName });
  }, [tableName, lang]);
  // A language picked in this browser (login screen, another table) but not yet on this account: save it.
  const hasOwnLang = !!game?.me?.lang;
  useEffect(() => {
    const chosen = storedLang();
    if (game && !hasOwnLang && chosen && chosen !== game.config?.lang) send('users/setLang', { lang: chosen }, { silent: true }).catch(() => {});
  }, [!!game, hasOwnLang]);
  const shellRef = useRef<HTMLDivElement>(null);
  const dockW = useDockWidth();
  const layout = useLayout();
  const narrow = useNarrow();
  const [moreOpen, setMoreOpen] = useState(false);
  const popped = usePoppedOut();
  const role = game?.me.role;
  const tabs = game && role ? mainTabs.filter((tb) => tb.roles.includes(role) && (!tb.phoneOnly || narrow) && (!tb.visible || tb.visible(game))) : [];
  // Tabs popped out to their own window are left out here (the top bar still lists main tabs, marked ⧉); the dock
  // folds away when none of its tabs is left. If every main tab is out, they all show here anyway.
  const inHere = tabs.filter((tb) => !popped.has(tb.id));
  const shown = inHere.length ? inHere : tabs;
  const want = ui.mainTab || layout.main;
  const current = shown.find((tb) => tb.id === want) || shown.find((tb) => tb.id === layout.split) || shown[0];
  // Phone: a tab asked for from anywhere (a link in the log, « show on the map »…) comes out from under the dock.
  const shownTab = useRef(current?.id);
  useEffect(() => {
    if (current?.id === shownTab.current) return;
    shownTab.current = current?.id;
    if (narrow && getUI().dockOpen) setUI({ dockOpen: false });
  }, [current?.id]);
  if (!game || !role || !current) return <div className="loading">{t('Connecting to the Matrix…')}</div>;
  // The whole dock popped out (DOCK_PANE): no dock here, a top bar button finds its window. Phones keep their dock
  // (their bottom bar needs it).
  const dockOut = popped.has(DOCK_PANE) && !narrow;
  const docks = dockOut ? [] : dockTabs.filter((tb) => tb.roles.includes(role) && !popped.has(tb.id));
  const dock = docks.find((tb) => tb.id === ui.dockTab) || docks[0];
  const Dock = dock?.component;
  const dockShown = ui.dockOpen && !!Dock;
  const connDot = <span className={'conn ' + (online ? 'on' : 'off')} title={online ? t('Connected') : t('Disconnected — reconnecting…')}></span>;
  const pill = <Badge color={role === 'gm' ? 'magenta' : 'cyan'}>{role === 'gm' ? t('GM') : game.me.name}</Badge>;

  // key=lang on the page, dock and sheet: a language switch remounts them, so nothing cached keeps the old language.
  return (
    <div
      ref={shellRef}
      className={'shell' + (dockShown ? '' : ' dock-closed') + (narrow ? ' shell-narrow' : '')}
      style={{ '--dock-w': `${dockW}px` } as CSSProperties}
    >
      <header className="topbar">
        <div className="brand" title={t('Table: {slug}', { slug: game.config.table?.slug || TABLE || '' })}>
          <div className="logo-mark small"></div>
          <span className="brand-name">{game.config.campaignName}</span>
        </div>
        {narrow ? (
          <div className="topbar-right">
            <ClockChip game={game} compact />
            <PaletteButton />
            <GettingStartedButton game={game} />
            {connDot}
            {pill}
          </div>
        ) : (
          <>
            <TopTabs game={game} tabs={tabs} shown={shown} current={current} />
            <div className="topbar-right">
              <ClockChip game={game} />
              <PaletteButton />
              <GettingStartedButton game={game} />
              <SplitButton tabs={shown} current={current} />
              <LangSwitch value={lang} onChange={pickLangLoggedIn} />
              {connDot}
              {pill}
              {dockOut ? (
                <DockOutButton />
              ) : (
                docks.length > 0 && (
                  <button className="icon-btn" title={ui.dockOpen ? t('Hide the panel') : t('Show the panel')} onClick={() => setUI({ dockOpen: !ui.dockOpen })}>
                    {ui.dockOpen ? '⇥' : '⇤'}
                  </button>
                )
              )}
              <button className="icon-btn" data-onb="help" title={t('Help')} aria-label={t('Help')} onClick={() => openHelp(current.id)}>
                ?
              </button>
              <button className="icon-btn" title={t('Log out')} onClick={logout}>
                ⏻
              </button>
            </div>
          </>
        )}
      </header>
      {game.ui?.announcement && <div className="announcement">{game.ui.announcement}</div>}
      <main className="main">
        <Workspace game={game} tabs={shown} current={current} lang={lang} />
      </main>
      {dockShown && Dock && (
        <aside className="dock">
          <DockGrip shellRef={shellRef} />
          <div className="ws-dock-head">
            <Tabs
              className="dock-tabs"
              tabs={docks.map((d) => ({ id: d.id, label: t(d.label), badge: d.badge ? d.badge(game) : null }))}
              value={dock.id}
              onChange={(id) => setUI({ dockTab: id })}
            />
            <DockPopButton />
            {narrow && (
              <button type="button" className="icon-btn ws-btn" title={t('Close')} aria-label={t('Close')} onClick={() => setUI({ dockOpen: false })}>
                ✕
              </button>
            )}
          </div>
          <div className="dock-body">
            <Dock key={lang} game={game} />
          </div>
        </aside>
      )}
      {narrow && (
        <PhoneNav
          game={game}
          tabs={shown}
          docks={docks}
          current={current}
          dockOpen={ui.dockOpen}
          dockTab={dock?.id || ''}
          moreOpen={moreOpen}
          setMoreOpen={setMoreOpen}
          lang={lang}
          onLang={pickLangLoggedIn}
        />
      )}
      <SheetModal game={game} lang={lang} />
      <CommandPalette key={`pal-${lang}`} game={game} tabs={shown} docks={docks} />
      <OnboardingHost key={lang} game={game} tabs={[...tabs, ...docks]} current={current.id} />
      {globalComponents.map((C, i) => (
        <C key={i} game={game} />
      ))}
    </div>
  );
}

/** Any actor's sheet in the global modal (openSheet(actorId)). */
function SheetModal({ game, lang }: { game: GameView; lang: string }) {
  const ui = useUI();
  const sheetActor = ui.sheetActorId ? game.actors[ui.sheetActorId] : null;
  if (!sheetActor || !ui.sheetActorId) return null;
  return (
    <Modal title={sheetActor.name} width={1100} onClose={() => setUI({ sheetActorId: null })}>
      <SheetView key={lang} game={game} actorId={ui.sheetActorId} />
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Pop-out window (/t/<slug>/?pane=<tab id>): one main or dock tab alone, or the whole dock (?pane=dock), e.g. on a
// second screen. Same login (the token is shared by the browser), its own connection; no ambience audio (the main
// window plays it).
// ---------------------------------------------------------------------------
function PopoutShell({ tabId }: { tabId: string }) {
  const game = useGame();
  const online = useConnected();
  const lang = useLang();
  const role = game?.me.role;
  const fits = (tb: (typeof mainTabs)[number]) => !!game && !!role && tb.roles.includes(role) && (!tb.visible || tb.visible(game));
  const isDock = tabId === DOCK_PANE;
  const main = isDock ? null : [...mainTabs, ...paneTabs].find((tb) => tb.id === tabId && fits(tb));
  const dockTab = isDock || main ? null : dockTabs.find((tb) => tb.id === tabId && fits(tb));
  const tab = main || dockTab;
  const label = isDock ? t('Panel') : tab ? t(tab.label) : '';
  const tableName = game?.config?.campaignName;
  // A main tab asked for here (open a map, a quest, the bestiary…) opens in the table window.
  useEffect(() => {
    setMainTabGuard((id, patch) => {
      if (id !== tabId) sendUI(null, patch);
      return true;
    });
    return () => setMainTabGuard(null);
  }, [tabId]);
  useEffect(() => {
    if (label) document.title = tableName ? t('{tab} — {name}', { tab: label, name: tableName }) : label;
  }, [label, tableName, lang]);
  if (!game) return <div className="loading">{t('Connecting to the Matrix…')}</div>;
  const C = tab?.component;
  return (
    <div className="ws-pop">
      {!online && <div className="ws-pop-offline">{t('Disconnected — reconnecting…')}</div>}
      {game.ui?.announcement && <div className="announcement">{game.ui.announcement}</div>}
      {isDock ? (
        <main className="main ws-pop-dock ws-pop-panel">
          <DockWindow game={game} lang={lang} />
        </main>
      ) : (
        <main className={'main' + (dockTab ? ' ws-pop-dock' : '')}>{C ? <C key={lang} game={game} /> : <div className="loading">{t('This view is not available')}</div>}</main>
      )}
      <SheetModal game={game} lang={lang} />
      {popoutGlobalComponents.map((G, i) => (
        <G key={i} game={game} />
      ))}
    </div>
  );
}

/** The whole dock in a pop-out window: its tab bar (own choice of tab, per window) and a button to put it back. */
function DockWindow({ game, lang }: { game: GameView; lang: string }) {
  const ui = useUI();
  const role = game.me.role;
  const docks = dockTabs.filter((tb) => tb.roles.includes(role));
  const dock = docks.find((tb) => tb.id === ui.dockTab) || docks[0];
  const Dock = dock?.component;
  if (!dock || !Dock) return <div className="loading">{t('This view is not available')}</div>;
  return (
    <>
      <div className="ws-dock-head">
        <Tabs
          className="dock-tabs"
          tabs={docks.map((d) => ({ id: d.id, label: t(d.label), badge: d.badge ? d.badge(game) : null }))}
          value={dock.id}
          onChange={(id) => setUI({ dockTab: id })}
        />
        <button type="button" className="icon-btn ws-btn" title={t('Put the panel back in the table window')} aria-label={t('Put the panel back in the table window')} onClick={putBack}>
          ⇲
        </button>
      </div>
      <div className="dock-body">
        <Dock key={lang} game={game} />
      </div>
    </>
  );
}

function Toasts() {
  const ui = useUI();
  return (
    <div className="toasts">
      {ui.toasts.map((tt) => (
        <div key={tt.id} className={'toast toast-' + tt.kind}>
          {tt.text}
        </div>
      ))}
    </div>
  );
}

function App() {
  useLang(); // re-render the whole tree on a language switch
  // An invitation link opens the login even with a session in this browser (another player's phone, or a test).
  const [authed, setAuthed] = useState(!!getToken() && !INVITE);
  useEffect(() => {
    if (!authed) return;
    let done = false;
    const s = connect((info) => {
      if (done) return;
      done = true;
      setToken(null);
      setAuthed(false);
      if (info?.reason === 'demo-reset') toast(t('The demo table has just been reset: please log in again'), 'warn');
      else toast(t('Session expired, please log in again'), 'warn');
    });
    return () => {
      s.disconnect();
    };
  }, [authed]);
  return (
    <>
      {authed ? POPOUT_TAB ? <PopoutShell tabId={POPOUT_TAB} /> : <Shell /> : <Login onDone={() => setAuthed(true)} />}
      <Toasts />
    </>
  );
}

// ---------------------------------------------------------------------------
// Table picker (/): the tables hosted on this server
// ---------------------------------------------------------------------------
interface TableListing {
  slug: string;
  name: string;
  demo?: boolean;
  online?: number;
  lang?: string;
}
function TablePicker() {
  const lang = useLang();
  const [list, setList] = useState<TableListing[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    fetch('/api/tables')
      .then((r) => r.json())
      .then((j) => setList(j.tables || []))
      .catch(() => setErr(t('Server unreachable')));
  }, []);
  useEffect(() => {
    document.title = t('Shadowrun — Choose your table');
  }, [lang]);
  return (
    <div className="login">
      <div className="login-card picker-card">
        <LangSwitch className="login-lang" value={lang} onChange={pickLangLoggedOut} />
        <div className="login-logo">
          <div className="logo-mark"></div>
          <div>
            <h1>Shadowrun</h1>
            <div className="muted">{t('Choose your table')}</div>
          </div>
        </div>
        {err && <div className="error">{err}</div>}
        {!list && !err && <div className="muted">{t('Loading…')}</div>}
        {list && !list.length && <div className="muted">{t('No open tables yet.')}</div>}
        {list && list.length > 0 && (
          <div className="picker-list">
            {list.map((tb) => (
              <a key={tb.slug} className="picker-table" href={`/t/${tb.slug}/`}>
                <span className="picker-name">
                  {tb.name}
                  {tb.demo ? (
                    <>
                      {' '}
                      <span className="demo-pill">{t('demo')}</span>
                    </>
                  ) : null}
                </span>
                <span className="muted small">
                  {tb.online ? tn(tb.online, 'connected::{n} online', 'connected.pl::{n} online') : t('nobody online')}
                  {isLang(tb.lang) ? ` · ${tb.lang!.toUpperCase()}` : ''}
                </span>
                <span className="btn btn-primary btn-sm">{t('Join')}</span>
              </a>
            ))}
          </div>
        )}
        <a className="login-switch muted small" href="/admin">
          {t('Server administration')}
        </a>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin page (/admin) and setup wizard (/setup) — loaded on demand
// ---------------------------------------------------------------------------
type LazyPage = ComponentType<{ onLang: (l: string) => void }>;
function lazyRoot(load: () => Promise<{ default: LazyPage }>) {
  return function LazyRoot() {
    useLang(); // re-render the whole tree on a language switch
    const [Page, setPage] = useState<LazyPage | null>(null);
    const [err, setErr] = useState('');
    useEffect(() => {
      load()
        .then((m) => setPage(() => m.default))
        .catch((e: Error) => setErr(t('Could not load: {reason}', { reason: e.message })));
    }, []);
    if (err)
      return (
        <div className="login">
          <div className="error">{err}</div>
        </div>
      );
    return (
      <>
        {Page ? <Page onLang={pickLangLoggedOut} /> : <div className="loading">{t('Loading…')}</div>}
        <Toasts />
      </>
    );
  };
}
const AdminRoot = lazyRoot(() => import('./modules/admin/AdminPage.tsx'));
const SetupRoot = lazyRoot(() => import('./modules/admin/SetupWizard.tsx'));

// ---------------------------------------------------------------------------
// Boot: initial language (browser choice, else the table's, else the browser's), dictionaries, first render.
// ---------------------------------------------------------------------------
async function initialLang(): Promise<string> {
  const chosen = storedLang();
  if (chosen) return chosen;
  if (TABLE && bootLobby) {
    const r = await Promise.race([bootLobby, new Promise<null>((res) => setTimeout(() => res(null), 3000))]);
    const l = r?.data?.table?.lang;
    return isLang(l) ? l! : 'fr';
  }
  return browserLang();
}

/** « Add to home screen »: the web app manifest of this table (opens straight into it, full screen) and the iOS icon. */
function linkAppManifest() {
  if (DISPLAY_TOKEN || POPOUT_TAB) return; // a display link or a pop-out window is not the app to install
  const link = (rel: string, href: string) => {
    const el = document.createElement('link');
    el.rel = rel;
    el.href = href;
    document.head.appendChild(el);
  };
  link('manifest', TABLE ? `/t/${encodeURIComponent(TABLE)}/manifest.webmanifest` : '/manifest.webmanifest');
  link('apple-touch-icon', '/icons/apple-touch-icon.png');
}
linkAppManifest();

const Route = /^\/admin\/?$/.test(location.pathname)
  ? AdminRoot
  : /^\/setup\/?$/.test(location.pathname)
    ? SetupRoot
    : TABLE
      ? DISPLAY_TOKEN
        ? DisplayApp
        : App
      : TablePicker;
const [first] = await Promise.all([initialLang(), loadDictionaries()]);
setLang(first); // the socket is not open yet: a logged-in user's own language arrives with the first state
try {
  document.documentElement.lang = getLang();
} catch {}
createRoot(document.getElementById('app')!).render(<Route />);
