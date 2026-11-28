// Modifier lines of a test (the actor's gear, qualities, powers, implants: shared/modifiers.ts) with their 📖 chips, the
// boxes to leave a bonus out, and the situational switches (« Tenue visible », « first meeting »…). Used by the roll dialog
// and the social test dialog; the server recomputes everything from `conditions` (switches on) and `ignore` (left out).
import { Toggle } from '../../lib/ui.tsx';
import { t } from '../../lib/i18n.ts';
import { ModChip, effectText, toggleText, type ModLine } from './modifiers-ui.tsx';

/** A modifier line of the dice pool or of the limit. */
export type PanelLine = ModLine & { kind: 'pool' | 'limit' };

/** Switches that would change something in these lines (`skip`: switches decided elsewhere, e.g. by the Matrix persona). */
export function switchesOf(lines: PanelLine[], skip: (key: string) => boolean = () => false): Record<string, ModLine[]> {
  const out: Record<string, ModLine[]> = {};
  for (const l of lines) if (!l.mod.baked && !l.mod.info && l.value !== null) for (const k of l.toggles || []) if (!skip(k)) (out[k] ||= []).push(l);
  return out;
}

interface Props {
  lines: PanelLine[];
  switches: Record<string, ModLine[]>;
  toggles: Set<string>;
  onToggle: (key: string, on: boolean) => void;
  onIgnore: (id: string, off: boolean) => void;
  /** The GM may leave out any modifier; players only bonuses. */
  gm: boolean;
}
export function RollModifiersPanel({ lines, switches, toggles, onToggle, onIgnore, gm }: Props) {
  return <>
    {lines.length > 0 && <div className="sh-rd-mods">
      <div className="field-label">{t('Modifiers (gear, qualities, powers, implants)')}</div>
      {lines.map((l) => {
        const canDrop = (l.state === 'applied' || l.state === 'ignored') && (gm || (l.value ?? 0) > 0);
        return <div className="sh-rd-mod" key={l.kind + l.mod.id}>
          {canDrop
            ? <input type="checkbox" checked={l.state === 'applied'} onChange={(e) => onIgnore(l.mod.id, !e.target.checked)} title={t('Count this modifier')} />
            : <span className="sh-rd-mod-dot" aria-hidden="true">{l.state === 'applied' ? '●' : '○'}</span>}
          <ModChip m={l.mod} state={l.state} />
          {l.kind === 'limit' ? <span className="faint small">{t('limit')}</span> : null}{l.state === 'off' ? <span className="faint small">{t('inactive')}</span> : null}
        </div>;
      })}
    </div>}
    {Object.keys(switches).length > 0 && <div className="col gap-s sh-rd-switches">
      {Object.entries(switches).map(([k, ls]) => <Toggle key={k} value={toggles.has(k)} onChange={(v) => onToggle(k, v)} label={t('{switch} ({effects})', { switch: toggleText(k), effects: [...new Set(ls.map((l) => effectText(l.mod)))].join(', ') })} />)}
    </div>}
  </>;
}
