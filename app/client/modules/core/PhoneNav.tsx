// Phone navigation (narrow screens, ≤ 900px; core-owned, wired in app.tsx): a bottom tab bar
// Map · My turn (players) · Sheet · Dice · Initiative · More, the dock tabs shown as a full-height sheet above the main pane, and the
// « More » sheet with the other tabs, « keep the screen on », the language and Log out. Desktop keeps the top tabs and the right dock.
// Docs: docs/modules/workspace.md (« Phone »).
import { useEffect } from 'react';
import { cx, LangSwitch, Toggle } from '../../lib/ui.tsx';
import { useKeepAwake, setKeepAwake } from './PhoneAlerts.tsx';
import { setUI } from '../../lib/ui-store.ts';
import { logout } from '../../lib/net.ts';
import { openHelp } from './Onboarding.tsx';
import { t } from '../../lib/i18n.ts';
import type { GameView } from '../../../shared/types.ts';
import type { WsTab } from './Workspace.tsx';
import './phone.css';

// ︎: text presentation, so phones don't swap these symbols for colour emoji.
const ICON = { map: '⌖', turn: '◉', sheet: '☰', dice: '⚄︎', combat: '⚔︎', more: '⋯' };

/** Ids of the main tabs that sit on the bar itself (the rest go under « More »). */
const SHEET_IDS = ['sheet', 'characters'];
const BAR_DOCKS = ['log', 'combat'];

export interface PhoneNavProps {
  game: GameView;
  tabs: WsTab[];
  docks: WsTab[];
  current: WsTab;
  dockOpen: boolean;
  dockTab: string;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  lang: string;
  onLang: (lang: string) => void;
}

/** Sum of the numeric badges of some tabs ('●' when one shows a non-numeric badge). */
function badgeOf(game: GameView, list: WsTab[]): string | number | null {
  let n = 0;
  let dot = false;
  for (const tb of list) {
    const b = tb.badge ? tb.badge(game) : null;
    if (typeof b === 'number') n += b;
    else if (b) dot = true;
  }
  return n || (dot ? '●' : null);
}

export function PhoneNav(props: PhoneNavProps) {
  const { game, tabs, docks, current, dockOpen, dockTab, moreOpen, setMoreOpen } = props;
  const awake = useKeepAwake();
  const mapTab = tabs.find((tb) => tb.id === 'map');
  const turnTab = tabs.find((tb) => tb.id === 'turn'); // players: « My turn » (sheet/TurnPage.tsx)
  const sheetTab = tabs.find((tb) => SHEET_IDS.includes(tb.id));
  const barMain = [mapTab, turnTab, sheetTab].filter((tb): tb is WsTab => !!tb);
  const barDocks = BAR_DOCKS.map((id) => docks.find((d) => d.id === id)).filter((d): d is WsTab => !!d);
  const moreMain = tabs.filter((tb) => !barMain.includes(tb));
  const moreDocks = docks.filter((d) => !barDocks.includes(d));

  // What the bar highlights: the open sheet, else the open dock tab, else the main tab.
  const active = moreOpen
    ? 'more'
    : dockOpen
      ? barDocks.some((d) => d.id === dockTab)
        ? 'dock:' + dockTab
        : 'more'
      : barMain.some((tb) => tb.id === current.id)
        ? 'main:' + current.id
        : 'more';

  const showMain = (id: string) => {
    setMoreOpen(false);
    setUI({ mainTab: id, dockOpen: false });
  };
  const showDock = (id: string) => {
    setMoreOpen(false);
    if (dockOpen && dockTab === id) setUI({ dockOpen: false });
    else setUI({ dockTab: id, dockOpen: true });
  };

  // Back button / Escape closes the « More » sheet.
  useEffect(() => {
    if (!moreOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [moreOpen]);

  const item = (key: string, icon: string, label: string, onClick: () => void, badge?: string | number | null) => (
    <button key={key} data-nav={key} type="button" className={cx('pnav-item', active === key && 'active')} aria-current={active === key ? 'page' : undefined} onClick={onClick}>
      <span className="pnav-icon" aria-hidden="true">
        {icon}
        {badge ? <span className="pnav-badge">{badge}</span> : null}
      </span>
      <span className="pnav-label">{label}</span>
    </button>
  );

  const moreBadge = badgeOf(game, [...moreMain, ...moreDocks]);
  const sheetLabel = sheetTab?.id === 'sheet' ? t('Sheet') : sheetTab ? t(sheetTab.label) : '';

  return (
    <>
      {moreOpen && (
        <div className="pnav-more-backdrop" onClick={(e) => e.target === e.currentTarget && setMoreOpen(false)}>
          <div className="pnav-more" role="dialog" aria-label={t('More')}>
            <div className="pnav-more-head">
              <span className="pnav-more-title">{game.config.campaignName}</span>
              <button type="button" className="icon-btn" title={t('Close')} aria-label={t('Close')} onClick={() => setMoreOpen(false)}>
                ✕
              </button>
            </div>
            <div className="pnav-more-grid">
              {moreMain.map((tb) => {
                const b = tb.badge ? tb.badge(game) : null;
                return (
                  <button key={tb.id} type="button" className={cx('pnav-tile', !dockOpen && tb.id === current.id && 'active')} onClick={() => showMain(tb.id)}>
                    <span className="pnav-tile-icon" aria-hidden="true">
                      {tb.icon}
                    </span>
                    <span className="pnav-tile-label">{t(tb.label)}</span>
                    {b ? <span className="pnav-badge">{b}</span> : null}
                  </button>
                );
              })}
              {moreDocks.map((d) => {
                const b = d.badge ? d.badge(game) : null;
                return (
                  <button key={'dock:' + d.id} type="button" className={cx('pnav-tile', dockOpen && d.id === dockTab && 'active')} onClick={() => showDock(d.id)}>
                    <span className="pnav-tile-icon" aria-hidden="true">
                      ◧
                    </span>
                    <span className="pnav-tile-label">{t(d.label)}</span>
                    {b ? <span className="pnav-badge">{b}</span> : null}
                  </button>
                );
              })}
            </div>
            <div className="pnav-more-opts">
              <Toggle value={awake} onChange={setKeepAwake} label={t('Keep the screen on')} title={t('While the table is open on this phone')} />
            </div>
            <div className="pnav-more-foot">
              <LangSwitch value={props.lang} onChange={props.onLang} />
              <span className="grow" />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setMoreOpen(false);
                  openHelp(dockOpen ? dockTab : current.id);
                }}
              >
                ? {t('Help')}
              </button>
              <button type="button" className="btn btn-ghost pnav-logout" onClick={logout}>
                ⏻ {t('Log out')}
              </button>
            </div>
          </div>
        </div>
      )}
      <nav className="pnav" aria-label={t('Navigation')}>
        {mapTab && item('main:map', ICON.map, t(mapTab.label), () => showMain('map'), mapTab.badge?.(game))}
        {turnTab && item('main:turn', ICON.turn, t('My turn'), () => showMain('turn'))}
        {sheetTab && item('main:' + sheetTab.id, ICON.sheet, sheetLabel, () => showMain(sheetTab.id), sheetTab.badge?.(game))}
        {barDocks.map((d) => item('dock:' + d.id, d.id === 'log' ? ICON.dice : ICON.combat, d.id === 'log' ? t('Dice') : t(d.label), () => showDock(d.id), d.badge?.(game)))}
        {item('more', ICON.more, t('More'), () => setMoreOpen(!moreOpen), moreBadge)}
      </nav>
    </>
  );
}
