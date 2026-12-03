// Side panels of the relationship board: the selected card or link. Text fields commit on blur (TextInput / MdEditor).
import { useRef } from 'react';
import { Button, Field, Select, TextInput, Toggle, confirmAction, cx } from '../../lib/ui.tsx';
import { send, upload } from '../../lib/net.ts';
import { t, tk } from '../../lib/i18n.ts';
import { toast } from '../../lib/ui-store.ts';
import { REL_LINK_KINDS, REL_NODE_KINDS, REL_STATUSES, linkKindDef, nodeKindDef, refInfo, type DerivedLink, type DerivedReason } from '/shared/relations.ts';
import { MdEditor } from '../campaign/common.tsx';
import { REF_TYPE_LABELS, cardImage, cardMissing, cardName, openLabel, openRef, refSource, relationsOf, type CampaignRefKind } from './common.tsx';
import type { Selection } from './RelationsBoard.tsx';
import { BoardIcon } from './icons.tsx';
import type { GameView, RelLink, RelLinkKind, RelNode, RelNodeKind, RelStatus } from '../../../shared/types.ts';

interface NodePanelProps {
  game: GameView;
  node: RelNode;
  onSelect: (s: Selection) => void;
  openCampaign: (kind: CampaignRefKind, id: string) => void;
}

export function NodePanel({ game, node, onSelect, openCampaign }: NodePanelProps) {
  const file = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<RelNode>) => send('relations/updateNode', { nodeId: node.id, patch: p }).catch(() => {});
  const name = cardName(game, node);
  const image = cardImage(game, node);
  const missing = cardMissing(game, node);
  const rel = relationsOf(game)!;
  const links = Object.values(rel.links).filter((l) => l.from === node.id || l.to === node.id);
  const acts = (game.campaign as { acts?: Array<{ id: string; title: string }> }).acts || [];
  const refName = node.ref ? refInfo(refSource(game), node.ref).name || node.refName || '' : '';

  const pickImage = async (f: File | undefined) => {
    if (!f) return;
    try {
      const { url } = await upload(f);
      await patch({ image: url });
    } catch (e) {
      toast((e as Error).message || t('Upload failed'), 'error');
    }
  };

  return (
    <div className="rel-panel">
      <div className="rel-panel-head">
        {image ? <img className="rel-panel-portrait" src={image} alt="" /> : <span className={`rel-icon big rk-${node.kind}`}><BoardIcon name={node.kind} /></span>}
        <div className="grow">
          <div className="rel-panel-title">{name}</div>
          {node.ref && (
            <div className="small muted">
              {t(REF_TYPE_LABELS[node.ref.type])} · {refName}
              {missing && <span className="rel-flag missing">{t('missing')}</span>}
            </div>
          )}
        </div>
      </div>
      {node.ref && !missing && (
        <Button small onClick={() => openRef(node.ref!, openCampaign)}>
          {openLabel(node.ref)}
        </Button>
      )}

      <Field label={t('Name')}>
        <TextInput value={node.label} placeholder={refName || t('Name on the card')} onChange={(label) => patch({ label })} maxLength={80} />
      </Field>
      <Field label={t('Subtitle')}>
        <TextInput value={node.subtitle} placeholder={t('Fixer, corp front, gang turf…')} onChange={(subtitle) => patch({ subtitle })} maxLength={80} />
      </Field>
      <div className="rel-row2">
        <Field label={t('Kind')}>
          <Select<RelNodeKind> value={node.kind} onChange={(kind) => patch({ kind })} options={REL_NODE_KINDS.map((k) => ({ value: k.id, label: `${k.icon} ${t(k.label)}` }))} />
        </Field>
        <Field label={t('Status')}>
          <Select<RelStatus> value={node.status} onChange={(status) => patch({ status })} options={REL_STATUSES.map((s) => ({ value: s.id, label: t(s.label) }))} />
        </Field>
      </div>
      <Field label={t('Tags')} hint={t('Separated by commas')}>
        <TextInput
          value={node.tags.join(', ')}
          placeholder={t('AG Chemie, Redmond…')}
          onChange={(v) => patch({ tags: v.split(',').map((x) => x.trim()).filter(Boolean) })}
        />
      </Field>
      {acts.length > 0 && (
        <Field label={t('Acts')}>
          <div className="rel-acts">
            {acts.map((a) => {
              const on = node.actIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  className={cx('rel-chip', on && 'on')}
                  onClick={() => patch({ actIds: on ? node.actIds.filter((x) => x !== a.id) : [...node.actIds, a.id] })}
                >
                  {a.title}
                </button>
              );
            })}
          </div>
        </Field>
      )}
      <Field label={t('Image')}>
        <div className="row gap-s">
          <Button small onClick={() => file.current?.click()}>
            {node.image ? t('Replace') : t('Upload')}
          </Button>
          {node.image && (
            <Button small onClick={() => patch({ image: '' })}>
              {t('Remove')}
            </Button>
          )}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pickImage(e.target.files?.[0])} />
        </div>
      </Field>
      <Field label={t('GM notes')}>
        <MdEditor value={node.body} rows={6} initialMode={node.body ? 'preview' : 'edit'} placeholder={t('Who they are, what they want, what they hide…')} onSave={(body) => patch({ body })} />
      </Field>

      <div className="rel-section-title">{t('Players')}</div>
      <RevealControls game={game} revealedTo={node.revealedTo} nodeIds={[node.id]} />
      <Field label={t('Name players see')} hint={t('Empty: the card’s name')}>
        <TextInput value={node.playerLabel} placeholder={name} onChange={(playerLabel) => patch({ playerLabel })} maxLength={80} />
      </Field>
      <Field label={t('What players know')}>
        <MdEditor
          value={node.playerBody}
          rows={4}
          initialMode={node.playerBody ? 'preview' : 'edit'}
          placeholder={t('Shown on their investigation board when you reveal the card.')}
          onSave={(playerBody) => patch({ playerBody })}
        />
      </Field>
      {image && <Toggle value={node.revealImage} onChange={(revealImage) => patch({ revealImage })} label={t('Show the image to players')} />}

      <div className="rel-section-title">{t('Links ({n})', { n: links.length })}</div>
      {!links.length && <div className="faint small">{t('Drag the knob on the right of the card onto another card.')}</div>}
      <ul className="rel-link-list">
        {links.map((l) => {
          const other = rel.nodes[l.from === node.id ? l.to : l.from];
          const def = linkKindDef(l.kind);
          const arrow = !l.directed ? '—' : l.from === node.id ? '→' : '←';
          return (
            <li key={l.id}>
              <button type="button" className="rel-link-item" onClick={() => onSelect({ type: 'link', id: l.id })}>
                <span className="rel-swatch" style={{ background: def.color }} />
                <span className="mono">{arrow}</span>
                <span className="grow">{other ? cardName(game, other) : '?'}</span>
                <span className="small muted">{l.label || t(def.label)}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="rel-panel-foot">
        <Button
          small
          variant="danger"
          onClick={async () => {
            const msg = links.length
              ? t('Remove “{name}” and its {n} links from the board?', { name, n: links.length })
              : t('Remove “{name}” from the board?', { name });
            if (await confirmAction(msg)) {
              await send('relations/deleteNode', { nodeId: node.id }).catch(() => {});
              onSelect(null);
            }
          }}
        >
          {t('Remove from the board')}
        </Button>
      </div>
    </div>
  );
}

interface LinkPanelProps {
  game: GameView;
  link: RelLink;
  onSelect: (s: Selection) => void;
}

export function LinkPanel({ game, link, onSelect }: LinkPanelProps) {
  const rel = relationsOf(game)!;
  const from = rel.nodes[link.from];
  const to = rel.nodes[link.to];
  const def = linkKindDef(link.kind);
  const patch = (p: Partial<RelLink> & { reverse?: boolean }) => send('relations/updateLink', { linkId: link.id, patch: p }).catch(() => {});
  return (
    <div className="rel-panel">
      <div className="rel-panel-head">
        <span className="rel-swatch big" style={{ background: def.color }} />
        <div className="grow rel-panel-title">{link.label || t(def.label)}</div>
      </div>
      <div className="rel-link-ends">
        <button type="button" className="rel-chip" onClick={() => from && onSelect({ type: 'node', id: from.id })}>
          {from ? cardName(game, from) : '?'}
        </button>
        <span className="mono">{link.directed ? '→' : '—'}</span>
        <button type="button" className="rel-chip" onClick={() => to && onSelect({ type: 'node', id: to.id })}>
          {to ? cardName(game, to) : '?'}
        </button>
      </div>
      <Field label={t('Kind')}>
        <Select<RelLinkKind>
          value={link.kind}
          // The arrow follows the new kind's default unless the GM had changed it from the old kind's default.
          onChange={(kind) => patch(link.directed === def.directed ? { kind, directed: linkKindDef(kind).directed } : { kind })} options={REL_LINK_KINDS.map((k) => ({ value: k.id, label: t(k.label) }))} />
      </Field>
      <Field label={t('Label')}>
        <TextInput value={link.label} placeholder={t(def.label)} onChange={(label) => patch({ label })} maxLength={80} />
      </Field>
      <div className="row gap-s">
        <Toggle value={link.directed} onChange={(directed) => patch({ directed })} label={t('One-way (arrow)')} />
        {link.directed && (
          <Button small onClick={() => patch({ reverse: true })}>
            {t('Reverse')}
          </Button>
        )}
      </div>
      <Field label={t('GM notes')}>
        <MdEditor value={link.notes} rows={5} initialMode={link.notes ? 'preview' : 'edit'} placeholder={t('How they know each other, what is at stake…')} onSave={(notes) => patch({ notes })} />
      </Field>
      <div className="rel-section-title">{t('Players')}</div>
      <RevealControls game={game} revealedTo={link.revealedTo} linkIds={[link.id]} ends={[from, to].filter((n): n is RelNode => !!n)} />
      <Field label={t('Label players see')} hint={t('Empty: the label above')}>
        <TextInput value={link.playerLabel} placeholder={link.label || t(def.label)} onChange={(playerLabel) => patch({ playerLabel })} maxLength={80} />
      </Field>
      <div className="rel-panel-foot">
        <Button
          small
          variant="danger"
          onClick={async () => {
            if (await confirmAction(t('Delete this link?'))) {
              await send('relations/deleteLink', { linkId: link.id }).catch(() => {});
              onSelect(null);
            }
          }}
        >
          {t('Delete the link')}
        </Button>
      </div>
    </div>
  );
}

/** Why an automatic link is drawn (English keys). */
const DERIVED_WHY: Record<DerivedReason, string> = {
  'quest-npc': tk('This NPC is linked to the quest (Campaign → Quests).'),
  'quest-map': tk('This map is linked to the quest (Campaign → Quests).'),
  'quest-thread': tk('The quest and the plot thread name each other.'),
  'place-quest': tk('The quest is set at this place (Seattle → place).'),
  'place-map': tk('This map belongs to the place (Seattle → place).'),
  contact: tk('This character has a contact with that name on their sheet.'),
  'news-about': tk('The news item is about this runner (Campaign → News).'),
  'news-quest': tk('The news item is attached to this quest (Campaign → News).'),
};

interface AutoLinkPanelProps {
  game: GameView;
  link: DerivedLink;
  onSelect: (s: Selection) => void;
}

/** An automatic link: where it comes from, and « Make it a real link » to label it, change it or reveal it later. */
export function AutoLinkPanel({ game, link, onSelect }: AutoLinkPanelProps) {
  const rel = relationsOf(game)!;
  const from = rel.nodes[link.from];
  const to = rel.nodes[link.to];
  const label = t(link.label.key, link.label.params);
  const promote = async () => {
    const id = await send<string>('relations/addLink', { link: { from: link.from, to: link.to, kind: link.kind, label, directed: link.directed } }).catch(() => null);
    if (id) onSelect({ type: 'link', id });
  };
  return (
    <div className="rel-panel">
      <div className="rel-panel-head">
        <span className="rel-swatch big rel-swatch-auto" />
        <div className="grow">
          <div className="rel-panel-title">{label}</div>
          <div className="small muted">{t('Automatic link')}</div>
        </div>
      </div>
      <div className="rel-link-ends">
        <button type="button" className="rel-chip" onClick={() => from && onSelect({ type: 'node', id: from.id })}>
          {from ? cardName(game, from) : '?'}
        </button>
        <span className="mono">{link.directed ? '→' : '—'}</span>
        <button type="button" className="rel-chip" onClick={() => to && onSelect({ type: 'node', id: to.id })}>
          {to ? cardName(game, to) : '?'}
        </button>
      </div>
      <p className="small muted">{t(DERIVED_WHY[link.reason])}</p>
      <Button small variant="primary" onClick={promote}>
        {t('Make it a real link')}
      </Button>
      <p className="faint small">{t('A real link can be labelled, coloured and given notes. The automatic one is then no longer drawn.')}</p>
    </div>
  );
}

const sees = (to: 'all' | string[], userId: string) => to === 'all' || to.includes(userId);

interface RevealProps {
  game: GameView;
  revealedTo: 'all' | string[];
  nodeIds?: string[];
  linkIds?: string[];
  /** A link's two cards: revealing the link reveals the hidden ones too (after a confirmation). */
  ends?: RelNode[];
}

/** Who sees a card or a link, and the buttons to reveal it (to all or one player) or hide it again. */
function RevealControls({ game, revealedTo, nodeIds = [], linkIds = [], ends = [] }: RevealProps) {
  const players = Object.values(game.users || {}).filter(Boolean);
  const reveal = async (to: 'all' | string[]) => {
    const targets = to === 'all' ? players.map((u) => u.id) : to;
    const hidden = ends.filter((n) => targets.some((u) => !sees(n.revealedTo, u)));
    if (hidden.length && !(await confirmAction(t('This also reveals: {names}. Continue?', { names: hidden.map((n) => cardName(game, n)).join(', ') })))) return;
    const res = await send<{ notified?: string[] }>('relations/reveal', { nodeIds, linkIds, to }).catch(() => null);
    if (res) toast(res.notified?.length ? t('Revealed on the investigation board') : t('Those players already see it'), res.notified?.length ? 'success' : 'info');
  };
  const hide = (from?: string[]) => send('relations/hide', { nodeIds, linkIds, ...(from ? { from } : {}) }).catch(() => {});
  if (!players.length) return <div className="faint small">{t('No players at this table yet.')}</div>;
  const none = revealedTo !== 'all' && !revealedTo.length;
  return (
    <div className="rel-reveal">
      <div className="small muted">
        {revealedTo === 'all' ? t('Revealed to all players') : none ? t('Hidden from players') : t('Revealed to some players')}
      </div>
      <div className="rel-acts">
        {players.map((u) => {
          const on = sees(revealedTo, u.id);
          return (
            <button
              key={u.id}
              type="button"
              className={cx('rel-chip', on && 'on')}
              aria-pressed={on}
              title={on ? t('Hide from {name}', { name: u.name }) : t('Reveal to {name}', { name: u.name })}
              onClick={() => (on ? hide([u.id]) : reveal([u.id]))}
            >
              {on ? '◉ ' : '○ '}
              {u.name}
            </button>
          );
        })}
      </div>
      <div className="row gap-s">
        {revealedTo !== 'all' && (
          <Button small variant="primary" onClick={() => reveal('all')}>
            {t('Reveal to all')}
          </Button>
        )}
        {!none && (
          <Button small variant="ghost" onClick={() => hide()}>
            {t('Hide from everyone')}
          </Button>
        )}
      </div>
    </div>
  );
}
