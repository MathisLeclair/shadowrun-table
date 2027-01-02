// GM: one contact for several runners at once ('actor/giveContact'). Opened from the Characters page (blank) or from a
// contact card (prefilled). Runners who already have a contact of that name are shown as such and left alone.
import { useId, useState } from 'react';
import { Button, Field, NumberInput, TextInput } from '../../lib/ui.tsx';
import { send } from '../../lib/net.ts';
import { toast } from '../../lib/ui-store.ts';
import { t, compare } from '../../lib/i18n.ts';
import { Avatar, Overlay, cssVars } from './common.tsx';
import { MAX_CONNECTION, MAX_LOYALTY, connectionOf, fold, hasContact, loyaltyOf } from '/shared/contacts.ts';
import type { Actor, Contact, GameView } from '../../../shared/types.ts';
import './contacts.css';

/** Names to suggest: NPCs in play, the bestiary, and the contacts the runners already have. */
function knownNames(game: GameView, pcs: Actor[]): string[] {
  const all = [
    ...Object.values(game.actors || {}).filter((a) => a.type === 'npc').map((a) => a.name),
    ...Object.values(game.bestiary || {}).map((b) => b.name),
    ...pcs.flatMap((a) => (a.contacts || []).map((c) => c.name)),
  ];
  const byKey = new Map<string, string>();
  for (const n of all) if (fold(n) && !byKey.has(fold(n))) byKey.set(fold(n), n);
  return [...byKey.values()].sort(compare);
}

export function GiveContactDialog({ game, from, onClose }: { game: GameView; from?: Contact; onClose: () => void }) {
  const listId = useId();
  const pcs = (Object.values(game.actors) as Actor[]).filter((a) => a.type === 'pc' && !a.retired && a.attributes).sort((a, b) => compare(a.name, b.name));
  const [name, setName] = useState(from?.name || '');
  const [role, setRole] = useState(from?.role || '');
  const [connection, setConnection] = useState(Math.max(1, connectionOf(from)));
  const [loyalty, setLoyalty] = useState(Math.max(1, loyaltyOf(from)));
  const [notes, setNotes] = useState(from?.notes || ''); // often the contact's job (Chummer imports); the GM edits them before sending
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [own, setOwn] = useState<Record<string, number>>({}); // Loyalty of one runner, when not the common one
  const [busy, setBusy] = useState(false);
  const names = knownNames(game, pcs);
  const fullName = names.find((n) => fold(n) === fold(name)) ?? name.trim(); // « sophie winters » → « Sophie Winters »
  const targets = pcs.filter((a) => !off.has(a.id) && !hasContact(a, name));

  // A name some runner already has as a contact: same role and Connection (Loyalty is personal).
  const pickName = (v: string) => {
    setName(v);
    const known = pcs.flatMap((a) => a.contacts || []).find((c) => fold(c.name) === fold(v));
    if (!known || !fold(v)) return;
    setRole(known.role || '');
    setConnection(Math.max(1, connectionOf(known)));
  };
  const toggle = (id: string) => {
    const n = new Set(off);
    n.has(id) ? n.delete(id) : n.add(id);
    setOff(n);
  };
  const go = async () => {
    setBusy(true);
    try {
      const res = await send<{ added: string[]; skipped: string[] }>('actor/giveContact', {
        actorIds: targets.map((a) => a.id), contact: { name: fullName, role, connection, loyalty, notes }, loyalty: own,
      });
      toast(t('{contact} added to {n} runner(s)', { contact: fullName, n: res.added.length }), 'success');
      onClose();
    } catch {
      // send() already showed the error
    } finally {
      setBusy(false);
    }
  };

  return <Overlay title={t('Give a contact')} onClose={onClose} width={560}>
    <div className="col">
      <div className="row wrap ct-give-fields">
        <Field label={t('Name')} className="grow">
          <TextInput live autoFocus={!from} list={listId} maxLength={120} value={name} onChange={pickName} />
          <datalist id={listId}>{names.map((n) => <option key={n} value={n} />)}</datalist>
        </Field>
        <Field label={t('Role')} className="grow"><TextInput live maxLength={120} value={role} onChange={setRole} /></Field>
      </div>
      <div className="row wrap">
        <Field label={t('contact::Connection')}><NumberInput value={connection} min={1} max={MAX_CONNECTION} onChange={setConnection} /></Field>
        <Field label={t('Loyalty (everyone)')}>
          <NumberInput value={loyalty} min={1} max={MAX_LOYALTY} onChange={(v) => { setLoyalty(v); setOwn({}); }} />
        </Field>
      </div>
      <Field label={t('Notes (the players can read them)')}><TextInput live multiline rows={2} value={notes} onChange={setNotes} /></Field>
      <div className="ct-give-pcs">
        {pcs.map((a) => {
          const has = hasContact(a, name);
          const on = !has && !off.has(a.id);
          return <div className={'ct-give-pc' + (on ? ' on' : '') + (has ? ' has' : '')} key={a.id} style={cssVars({ '--pc': a.color || '#3fd6d0' })}>
            <label>
              <input type="checkbox" checked={on} disabled={has} onChange={() => toggle(a.id)} />
              <Avatar actor={a} size={28} />
              <span>{a.name}</span>
            </label>
            {has
              ? <span className="faint small">{t('Already a contact')}</span>
              : on && <span className="row gap-s small">
                <span className="faint">{t('Loyalty')}</span>
                <NumberInput small value={own[a.id] ?? loyalty} min={1} max={MAX_LOYALTY} onChange={(v) => setOwn({ ...own, [a.id]: v })} />
              </span>}
          </div>;
        })}
      </div>
      <div className="row spread">
        <span className="muted small">{t('{n} runner(s)', { n: targets.length })}</span>
        <div className="row">
          <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={busy || !name.trim() || !targets.length} onClick={go}>{t('Give the contact')}</Button>
        </div>
      </div>
    </div>
  </Overlay>;
}
