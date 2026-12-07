// Player invitations (#208), GM side: « Invite a player » dialog (who, which character, how long, how many logins),
// the invitation's QR code shown large (full screen on request) with its link to copy, the list in Settings, and the
// address the links use (a phone can't open « localhost »). Opened from anywhere with openInvite() (Settings, a runner
// card, the getting-started list); InviteHost is mounted once in the table shell (registry globalComponents).
// Docs: docs/modules/invites.md.
import { useEffect, useRef, useState } from 'react';
import { Button, Badge, Empty, Field, Modal, Panel, Select, TextInput, confirmAction, copyText } from '../../lib/ui.tsx';
import { api, send, TABLE, type GameProps } from '../../lib/net.ts';
import { setUI, toast, useUI } from '../../lib/ui-store.ts';
import { fmtDate, t, tk, tn } from '../../lib/i18n.ts';
import { INVITE_EXPIRY_HOURS, MAX_INVITES, inviteLink, inviteStatus } from '/shared/invites.ts';
import type { Actor, GameView, InviteHosts, PlayerInvite } from '../../../shared/types.ts';
import { QrCode } from './QrCode.tsx';
import './invites.css';

/** Opens the « Invite a player » dialog, optionally for one character. */
export function openInvite(opts: { characterId?: string } = {}) {
  setUI({ inviteDialog: { characterId: opts.characterId || '' } });
}
/** Shows an existing invitation's QR code. */
export function showInviteQr(inviteId: string) {
  setUI({ inviteQr: inviteId });
}

// ---------------------------------------------------------------------------
// The address links use
// ---------------------------------------------------------------------------
const BASE_KEY = 'sr.inviteBase';
const isLocal = (url: string) => /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(url);
let hostsCache: Promise<InviteHosts | null> | null = null;

/** The addresses the GM can pick (public URL, this page's address, LAN addresses) and the one in use. */
function useInviteBase(): { base: string; options: string[]; setBase: (b: string) => void } {
  const [hosts, setHosts] = useState<InviteHosts | null>(null);
  const [stored, setStored] = useState<string | null>(() => {
    try {
      return localStorage.getItem(BASE_KEY);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    hostsCache ??= api<InviteHosts>('/api/invite-hosts').catch(() => null);
    hostsCache.then(setHosts);
  }, []);
  const origin = location.origin;
  const options = [...new Set([hosts?.publicUrl, origin, ...(hosts?.lan || [])].filter((u): u is string => !!u))];
  const fallback = hosts?.publicUrl || (!isLocal(origin) ? origin : hosts?.lan?.[0]) || origin;
  const base = stored && options.includes(stored) ? stored : fallback;
  const setBase = (b: string) => {
    setStored(b);
    try {
      localStorage.setItem(BASE_KEY, b);
    } catch {}
  };
  return { base, options, setBase };
}

function BasePicker({ base, options, setBase }: ReturnType<typeof useInviteBase>) {
  return (
    <Field
      label={t('Address in the links')}
      hint={isLocal(base) ? t('« localhost » only works on this computer: pick an address phones can reach (same Wi-Fi), or set SR_PUBLIC_URL on the server.') : t('Phones must reach this address (same Wi-Fi, or the server’s public address).')}
    >
      <Select value={base} options={options.map((o) => ({ value: o, label: o }))} onChange={setBase} />
    </Field>
  );
}

const linkOf = (game: GameView, base: string, inv: PlayerInvite) => inviteLink(base, game.config.table?.slug || TABLE || '', inv.token);
const pcsOf = (game: GameView): Actor[] => Object.values(game.actors).filter((a): a is Actor => !!a && a.type === 'pc' && !a.retired);
const ownerOf = (game: GameView, actorId: string) => Object.values(game.users || {}).find((u) => (u.characterIds || []).includes(actorId));

async function copyLink(url: string) {
  if (await copyText(url)) toast(t('Link copied'), 'success');
  else toast(t('Could not copy: select the link and copy it by hand'), 'error');
}

// ---------------------------------------------------------------------------
// QR code view
// ---------------------------------------------------------------------------
function QrView({ game, inv, picker }: { game: GameView; inv: PlayerInvite; picker: ReturnType<typeof useInviteBase> }) {
  const box = useRef<HTMLDivElement>(null);
  const url = linkOf(game, picker.base, inv);
  const who = inv.characterId ? game.actors[inv.characterId]?.name : null;
  const full = () => {
    const el = box.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => toast(t('Full screen is not available here'), 'warn'));
  };
  return (
    <div className="inv-show">
      <div ref={box} className="inv-qr-box" onClick={() => document.fullscreenElement && full()}>
        <QrCode text={url} size={300} title={t('QR code of the invitation')} />
        <div className="inv-qr-caption">
          <strong>{game.config.campaignName}</strong>
          {(inv.name || who) && <span>{[inv.name, who].filter(Boolean).join(' · ')}</span>}
          <span className="inv-qr-scan">{t('Scan to join the table')}</span>
        </div>
      </div>
      <div className="inv-link row wrap">
        <code className="mono cyan">{url}</code>
      </div>
      <div className="row wrap">
        <Button small onClick={() => copyLink(url)}>
          {t('Copy the link')}
        </Button>
        <Button small onClick={full}>
          {t('Full screen')}
        </Button>
      </div>
      <BasePicker {...picker} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// « Invite a player » dialog
// ---------------------------------------------------------------------------
const HOURS_LABEL: Record<number, string> = { 24: tk('One day'), 168: tk('One week'), 720: tk('One month') };

function InviteDialog({ game, characterId, onClose }: { game: GameView; characterId: string; onClose: () => void }) {
  const picker = useInviteBase();
  const free = pcsOf(game).filter((a) => !ownerOf(game, a.id));
  const [name, setName] = useState('');
  const [charId, setCharId] = useState(characterId);
  const [hours, setHours] = useState('168');
  const [uses, setUses] = useState('1');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const created = createdId ? game.invites?.[createdId] : null;
  const create = async () => {
    setBusy(true);
    try {
      const res = await send<{ id: string }>('invites/create', { name, characterId: charId || null, hours: Number(hours), uses: charId ? 1 : Number(uses) });
      setCreatedId(res.id);
    } catch {
      // send() already shows the error
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t('Invite a player')} width={560} onClose={onClose}>
      {created ? (
        <>
          <QrView game={game} inv={created} picker={picker} />
          <div className="inv-foot">
            <span className="muted small">{t('The player still chooses their own PIN. Delete the invitation in Settings to stop the link.')}</span>
            <span className="grow" />
            <Button variant="primary" onClick={onClose}>
              {t('Done')}
            </Button>
          </div>
        </>
      ) : (
        <div className="col">
          <p className="muted inv-lead">{t('A link and a QR code that open this table’s login with the name and the character filled in. Players at the table scan it; send the link to remote players.')}</p>
          <div className="grid-2">
            <Field label={t('Player name (optional)')} hint={t('Filled in; the player can change it.')}>
              <TextInput value={name} onChange={setName} live placeholder={t('e.g. Baptiste')} />
            </Field>
            <Field label={t('Character')}>
              <Select
                value={charId}
                options={[
                  { value: '', label: t('Their choice (a free character, or none)') },
                  ...free.map((a) => ({ value: a.id, label: a.name })),
                  ...(characterId && !free.some((a) => a.id === characterId) && game.actors[characterId] ? [{ value: characterId, label: game.actors[characterId].name, disabled: true }] : []),
                ]}
                onChange={setCharId}
              />
            </Field>
            <Field label={t('Valid for')}>
              <Select value={hours} options={INVITE_EXPIRY_HOURS.map((h) => ({ value: String(h), label: t(HOURS_LABEL[h]) }))} onChange={setHours} />
            </Field>
            <Field label={t('Logins')} hint={charId ? t('One login: the character goes to one player.') : undefined}>
              <Select
                value={charId ? '1' : uses}
                options={[
                  { value: '1', label: t('One player') },
                  { value: '6', label: t('Up to 6 players (the whole group)') },
                ]}
                onChange={setUses}
                disabled={!!charId}
              />
            </Field>
          </div>
          {characterId && ownerOf(game, characterId) && (
            <div className="error">{t('{name} is already played by {player}.', { name: game.actors[characterId]?.name || '', player: ownerOf(game, characterId)!.name })}</div>
          )}
          <div className="inv-foot">
            <span className="grow" />
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" disabled={busy || (!!charId && !!ownerOf(game, charId))} onClick={create}>
              {t('Create the invitation')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function QrModal({ game, inviteId, onClose }: { game: GameView; inviteId: string; onClose: () => void }) {
  const picker = useInviteBase();
  const inv = game.invites?.[inviteId];
  if (!inv) return null;
  return (
    <Modal title={t('Invitation')} width={560} onClose={onClose}>
      <QrView game={game} inv={inv} picker={picker} />
    </Modal>
  );
}

/** Global (GM only): the dialogs opened by openInvite() / showInviteQr(). */
export function InviteHost({ game }: GameProps) {
  const ui = useUI();
  if (game.me.role !== 'gm') return null;
  return (
    <>
      {ui.inviteDialog && <InviteDialog game={game} characterId={ui.inviteDialog.characterId || ''} onClose={() => setUI({ inviteDialog: null })} />}
      {ui.inviteQr && <QrModal game={game} inviteId={ui.inviteQr} onClose={() => setUI({ inviteQr: null })} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Settings → « Player invitations »
// ---------------------------------------------------------------------------
export function InvitesPanel({ game }: GameProps) {
  const picker = useInviteBase();
  const now = Date.now();
  const list = Object.values(game.invites || {}).sort((a, b) => b.createdAt - a.createdAt);
  if (game.config.table?.demo) return null;
  const remove = async (inv: PlayerInvite) => {
    if (await confirmAction(t('Delete this invitation? Its link stops working at once.'))) send('invites/delete', { inviteId: inv.id }).catch(() => {});
  };
  const statusBadge = (inv: PlayerInvite) => {
    const s = inviteStatus(inv, now);
    if (s === 'used') return <Badge>{t('used')}</Badge>;
    if (s === 'expired') return <Badge color="red">{t('expired')}</Badge>;
    return <Badge color="green">{t('fem::active')}</Badge>;
  };
  return (
    <>
      <h3 className="section-title">{t('Player invitations')}</h3>
      <Panel
        pad={false}
        actions={
          <Button small variant="primary" disabled={list.length >= MAX_INVITES} onClick={() => openInvite()}>
            {t('Invite a player')}
          </Button>
        }
      >
        {list.length ? (
          <table className="sr inv-table">
            <thead>
              <tr>
                <th>{t('Player')}</th>
                <th>{t('Character')}</th>
                <th>{t('Status')}</th>
                <th>{t('Logins')}</th>
                <th>{t('Expires')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((inv) => {
                const active = inviteStatus(inv, now) === 'active';
                const came = inv.usedBy.map((id) => game.users?.[id]?.name).filter(Boolean);
                return (
                  <tr key={inv.id}>
                    <td>{inv.name || <span className="muted">{t('(any name)')}</span>}</td>
                    <td>{inv.characterId ? game.actors[inv.characterId]?.name || '—' : <span className="muted">{t('their choice')}</span>}</td>
                    <td>{statusBadge(inv)}</td>
                    <td title={came.join(', ')}>
                      {inv.used}/{inv.uses}
                    </td>
                    <td>{fmtDate(inv.expiresAt)}</td>
                    <td className="right inv-actions">
                      {active && (
                        <>
                          <Button small onClick={() => showInviteQr(inv.id)}>
                            {t('QR code')}
                          </Button>
                          <Button small variant="ghost" onClick={() => copyLink(linkOf(game, picker.base, inv))}>
                            {t('Copy the link')}
                          </Button>
                        </>
                      )}
                      <Button small variant="danger" onClick={() => remove(inv)}>
                        {t('Delete')}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty>{t('No invitation yet. « Invite a player » makes a link and a QR code that fill in the login for them.')}</Empty>
        )}
        <div className="inv-panel-foot">
          <BasePicker {...picker} />
          <span className="muted small">{tn(list.length, '{n} invitation', '{n} invitations')}</span>
        </div>
      </Panel>
    </>
  );
}
