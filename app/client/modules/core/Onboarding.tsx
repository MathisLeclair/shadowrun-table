// Onboarding (#206, core-owned, wired in app.tsx): the GM's « Getting started » checklist (top bar button while
// something is left, steps detected from the table), the players' welcome tour (shown once, at the first login), and
// the « ? » help of the tab in front (help.ts). What a user closed is remembered on the server, per user
// (`users/onboarding`, view.me.onboarding). Nothing shows by itself on the public demo table.
// Docs: docs/modules/onboarding.md.
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Modal, cx, copyText } from '../../lib/ui.tsx';
import { send, TABLE } from '../../lib/net.ts';
import { getUI, goTab, setUI, toast, useNarrow, useUI } from '../../lib/ui-store.ts';
import { t } from '../../lib/i18n.ts';
import { tabHelp } from './help.ts';
import type { Actor, Campaign, GameView, OnboardingKey } from '../../../shared/types.ts';
import type { WsTab } from './Workspace.tsx';
import './onboarding.css';

/** Opens the help of a tab (main or dock tab id). */
export function openHelp(tabId: string) {
  setUI({ helpTab: tabId });
}

function markDone(key: OnboardingKey, done = true) {
  return send('users/onboarding', { key, done }, { silent: true }).catch(() => {});
}

const isDemo = (game: GameView) => !!game.config.table?.demo;

/** The players' link of this table. */
export function playerLink(game: GameView): string {
  return `${location.origin}/t/${game.config.table?.slug || TABLE || ''}/`;
}

// ---------------------------------------------------------------------------
// GM: getting-started checklist
// ---------------------------------------------------------------------------
interface Step {
  id: string;
  done: boolean;
  title: string;
  text: string;
  action?: { label: string; run: () => void };
  extra?: ReactNode;
}

const showTab = (id: string) => () => {
  setUI({ checklistOpen: false });
  goTab(id);
};

/** The checklist, each step detected from the table as it is. */
export function checklistSteps(game: GameView): Step[] {
  const actors = Object.values(game.actors || {}).filter((a): a is Actor => !!a);
  const users = Object.values(game.users || {});
  const campaign = game.campaign as Campaign | undefined;
  const link = playerLink(game);
  return [
    {
      id: 'characters',
      done: actors.some((a) => a.type === 'pc' && !a.retired),
      title: t('Create the runners'),
      text: t('Import Chummer files or create runners in Characters, or let the players build theirs in Creation (you approve them).'),
      action: { label: t('Characters'), run: showTab('characters') },
    },
    {
      id: 'players',
      done: users.length > 0,
      title: t('Invite the players'),
      text: t('Send them the table’s link: they type a name, pick a runner and they are in. A PIN of their choice protects their access.'),
      extra: (
        <div className="onb-link">
          <code>{link}</code>
          <Button small onClick={() => copyText(link).then((ok) => toast(ok ? t('Link copied') : t('Copy failed'), ok ? 'success' : 'error'))}>
            {t('Copy')}
          </Button>
        </div>
      ),
    },
    {
      id: 'assign',
      done: users.some((u) => (u.characterIds || []).length > 0),
      title: t('Give each player a runner'),
      text: t('Players pick their runner when they join; Settings → Players changes who plays whom.'),
      action: { label: t('Settings'), run: showTab('settings') },
    },
    {
      id: 'map',
      done: Object.keys(game.maps || {}).length > 0,
      title: t('Prepare a map'),
      text: t('Draw one in Maps or take a ready-made map from the server library, then show it to the players.'),
      action: { label: t('Maps'), run: showTab('maps') },
    },
    {
      id: 'npcs',
      done: actors.some((a) => a.type !== 'pc'),
      title: t('Put NPCs in play'),
      text: t('Pick them in the Bestiary and place them on the map with its bestiary drawer.'),
      action: { label: t('Bestiary'), run: showTab('bestiary') },
    },
    {
      id: 'story',
      done: (campaign?.quests || []).length > 0,
      title: t('Write the first quest'),
      text: t('Campaign holds acts, quests and handouts; its quest pack library has ready-made runs.'),
      action: { label: t('Campaign'), run: showTab('campaign') },
    },
    {
      id: 'roll',
      done: (game.log || []).some((e) => e.kind === 'roll'),
      title: t('Roll the first dice'),
      text: t('Type /r 6 in the log, or click a skill on a sheet.'),
      action: {
        label: t('Log & dice'),
        run: () => setUI({ checklistOpen: false, dockTab: 'log', dockOpen: true }),
      },
    },
  ];
}

/** Top bar button « Getting started n/7 »: GM only, while a step is left and the list wasn't hidden. */
export function GettingStartedButton({ game }: { game: GameView }) {
  if (game.me.role !== 'gm' || game.me.onboarding?.checklist) return null;
  const steps = checklistSteps(game);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  return (
    <button type="button" className="btn btn-ghost onb-start-btn" title={t('Getting started')} onClick={() => setUI({ checklistOpen: true })}>
      <span className="onb-start-label">{t('Getting started')}</span> {done}/{steps.length}
    </button>
  );
}

function Checklist({ game, onClose }: { game: GameView; onClose: () => void }) {
  const steps = checklistSteps(game);
  const done = steps.filter((s) => s.done).length;
  const hidden = !!game.me.onboarding?.checklist;
  return (
    <Modal title={t('Getting started')} width={620} onClose={onClose}>
      <p className="muted onb-lead">
        {done === steps.length ? t('Everything is ready. Have a good game!') : t('A few steps to get your table ready. Each one ticks itself once it is done.')}
      </p>
      <ol className="onb-steps">
        {steps.map((s) => (
          <li key={s.id} className={cx('onb-step', s.done && 'done')}>
            <span className="onb-check" aria-label={s.done ? t('onb::Done') : t('To do')}>
              {s.done ? '✓' : ''}
            </span>
            <div className="onb-step-body">
              <strong>{s.title}</strong>
              <span className="muted">{s.text}</span>
              {!s.done && s.extra}
            </div>
            {!s.done && s.action && (
              <Button small onClick={s.action.run}>
                {s.action.label}
              </Button>
            )}
          </li>
        ))}
      </ol>
      <div className="onb-foot">
        <span className="muted small">{t('The ? button at the top explains the tab you are on.')}</span>
        <span className="grow" />
        {!hidden && done < steps.length && (
          <Button
            variant="ghost"
            onClick={() => {
              markDone('checklist');
              onClose();
            }}
          >
            {t('Hide this list')}
          </Button>
        )}
        <Button variant="primary" onClick={onClose}>
          {t('Close')}
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Players: welcome tour
// ---------------------------------------------------------------------------
function tourSteps(game: GameView, narrow: boolean): { title: string; text: string }[] {
  const hasRunner = (game.me.characterIds || []).length > 0;
  return [
    {
      title: t('Welcome to {name}', { name: game.config.campaignName }),
      text: t('This is your table for the game: the GM runs the session, you play your runner from here. This short tour shows where things are.'),
    },
    {
      title: t('My sheet'),
      text:
        t('Your runner: click a skill or a weapon’s attack to open the roll dialog. Wound penalties, modifiers and Edge are counted in, and the result goes to the log for everyone.') +
        (hasRunner ? '' : ' ' + t('No runner yet? Ask the GM to give you one, or build one in Creation.')),
    },
    narrow
      ? {
          title: t('Dice and Initiative'),
          text: t('The Dice and Initiative buttons at the bottom open the log (chat, whispers, every roll) and the initiative order during a fight. My turn puts your fight on one screen.'),
        }
      : {
          title: t('Log & dice'),
          text: t('The panel on the right holds the log (chat, whispers, every roll) and the initiative order during a fight. Type /r 12 there to roll 12 dice.'),
        },
    {
      title: t('Map'),
      text: narrow
        ? t('The scene the GM shows. Drag your token to move; a long press pings a spot for everyone.')
        : t('The scene the GM shows. Drag your token to move; Alt+click pings a spot for everyone and M opens the ruler.'),
    },
    {
      title: t('Everything else'),
      text: t('Shop, Advancement, Matrix, Magic, Notes, Files: the other tabs follow what your runner does. Purchases and karma spending go to the GM for approval.'),
    },
    {
      title: t('Lost?'),
      text: narrow
        ? t('Help, under More, explains the tab you are on, and replays this tour.')
        : t('The ? button at the top explains the tab you are on, and replays this tour.'),
    },
  ];
}

function Tour({ game, onClose }: { game: GameView; onClose: () => void }) {
  const narrow = useNarrow();
  const steps = tourSteps(game, narrow);
  const [i, setI] = useState(0);
  const step = steps[Math.min(i, steps.length - 1)];
  const last = i >= steps.length - 1;
  return (
    <Modal title={step.title} width={520} onClose={onClose}>
      <p className="onb-tour-text">{step.text}</p>
      <div className="onb-dots" aria-hidden="true">
        {steps.map((s, k) => (
          <span key={s.title} className={cx('onb-dot', k === i && 'on')} />
        ))}
      </div>
      <div className="onb-foot">
        {!last && (
          <Button variant="ghost" onClick={onClose}>
            {t('Skip the tour')}
          </Button>
        )}
        <span className="grow" />
        {i > 0 && <Button onClick={() => setI(i - 1)}>{t('Back')}</Button>}
        <Button variant="primary" onClick={() => (last ? onClose() : setI(i + 1))}>
          {last ? t('Let’s play') : t('Next')}
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Help of a tab
// ---------------------------------------------------------------------------
function Help({ game, tabs, tabId, onClose }: { game: GameView; tabs: WsTab[]; tabId: string; onClose: () => void }) {
  const role = game.me.role;
  const tab = tabs.find((tb) => tb.id === tabId) || tabs[0];
  const text = tab ? tabHelp(tab.id, role) : null;
  const others = tabs.filter((tb) => tb.id !== tab?.id && tabHelp(tb.id, role));
  return (
    <Modal title={tab ? t('Help: {tab}', { tab: t(tab.label) }) : t('Help')} width={620} onClose={onClose}>
      <p className="onb-help-text">{text ? t(text) : t('No help for this tab yet.')}</p>
      {others.length > 0 && (
        <>
          <div className="onb-help-sub muted small">{t('Other tabs')}</div>
          <div className="onb-help-tabs">
            {others.map((tb) => (
              <Button key={tb.id} small variant="ghost" onClick={() => setUI({ helpTab: tb.id })}>
                {t(tb.label)}
              </Button>
            ))}
          </div>
        </>
      )}
      <div className="onb-foot">
        {role === 'gm' ? (
          <Button
            onClick={() => {
              if (game.me.onboarding?.checklist) markDone('checklist', false);
              setUI({ helpTab: null, checklistOpen: true });
            }}
          >
            {t('Getting started')}
          </Button>
        ) : (
          <Button onClick={() => setUI({ helpTab: null, tourOpen: true })}>{t('Replay the welcome tour')}</Button>
        )}
        <span className="grow" />
        <Button variant="primary" onClick={onClose}>
          {t('Close')}
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Host (in the table shell): the modals above, and what opens by itself
// ---------------------------------------------------------------------------
const AUTO_KEY = 'sr-onboarding-auto:';

export function OnboardingHost({ game, tabs }: { game: GameView; tabs: WsTab[] }) {
  const ui = useUI();
  const role = game.me.role;
  // Players: the tour opens by itself until they finished or closed it once (not on the demo table).
  const [tourSeen, setTourSeen] = useState(false);
  const autoTour = role === 'player' && !isDemo(game) && !game.me.onboarding?.tour && !tourSeen;
  // GM: the checklist opens by itself on a table where nothing is done yet, once per browser session.
  useEffect(() => {
    if (role !== 'gm' || isDemo(game) || game.me.onboarding?.checklist) return;
    const key = AUTO_KEY + (game.config.table?.slug || TABLE || '');
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      return;
    }
    if (!checklistSteps(game).some((s) => s.done)) setUI({ checklistOpen: true });
  }, [role]);
  const closeTour = () => {
    setTourSeen(true);
    if (getUI().tourOpen) setUI({ tourOpen: false });
    if (!game.me.onboarding?.tour) markDone('tour');
  };
  return (
    <>
      {ui.helpTab && <Help game={game} tabs={tabs} tabId={ui.helpTab} onClose={() => setUI({ helpTab: null })} />}
      {ui.checklistOpen && role === 'gm' && <Checklist game={game} onClose={() => setUI({ checklistOpen: false })} />}
      {role === 'player' && !ui.helpTab && (ui.tourOpen || autoTour) && <Tour game={game} onClose={closeTour} />}
    </>
  );
}
