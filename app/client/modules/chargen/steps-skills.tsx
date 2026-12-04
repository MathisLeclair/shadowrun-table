// Wizard steps: Compétences (active skills, groups, specializations) and Contacts & connaissances.
import { useState } from 'react';
import { Button, Select, TextInput, NumberInput, Badge, Panel, IconButton, Field, Toggle, cx } from '../../lib/ui.tsx';
import { SKILLS, SKILL_CATEGORIES, type SkillDef, type SkillCategory } from '/shared/sr5.ts';
import { t, tn, getLang, attrShort, skillLabel, skillGroupLabel, skillCategoryLabel } from '../../lib/i18n.ts';
import { KNOWLEDGE_TYPES, skillAllowed, rowId, LIMITS } from '/shared/chargen.ts';
import { Budget, PointsKarma, StepIssues } from './common.tsx';
import type { DraftData, KnowledgeType } from '../../../shared/types.ts';
import type { StepProps } from './types.ts';
import { BookRef } from '../books/BookRef.tsx';
import { skillRef } from '/shared/bookrefs.ts';
import { SkillInfo } from './SkillInfo.tsx';
import { SKILL_SPECS } from './skill-info.ts';
import './skills.css';

type SkillRow = DraftData['skills'][number];
type KnowledgeRow = DraftData['knowledge'][number];
type ContactRow = DraftData['contacts'][number];

// ---------------------------------------------------------------------------
// Active skills
// ---------------------------------------------------------------------------
export function StepSkills({ data, update, result, issues }: StepProps) {
  const r = result;
  const freeIds: string[] = r.magic.freeSkillIds;
  const freeGroupId: string = r.magic.freeGroupId || '';
  const freeGroupRating: number = r.magic.row?.group?.rating || 0;
  const groupR: Record<string, number> = r.groups;
  const [investedOnly, setInvestedOnly] = useState(false);
  const ensure = (d: DraftData, id: string): SkillRow => {
    let s = d.skills.find((x) => x.id === id);
    if (!s) {
      s = { id, points: 0, karma: 0, spec: '', specKarma: false };
      d.skills.push(s);
    }
    return s;
  };
  // Every skill and group is listed: a row with nothing bought is dropped from the draft.
  const prune = (d: DraftData) => {
    d.skills = d.skills.filter((x) => x.points || x.karma || x.spec || freeIds.includes(x.id));
    d.groups = d.groups.filter((g) => g.points || g.karma);
  };
  const setField = <K extends keyof SkillRow>(id: string, k: K, v: SkillRow[K]) =>
    update((d) => {
      ensure(d, id)[k] = v;
      prune(d);
    });
  const setGroup = (id: string, k: 'points' | 'karma', v: number) =>
    update((d) => {
      let g = d.groups.find((x) => x.id === id);
      if (!g) {
        g = { id, points: 0, karma: 0 };
        d.groups.push(g);
      }
      g[k] = v;
      prune(d);
    });
  const reset = (id: string) => update((d) => (d.skills = d.skills.filter((s) => s.id !== id)));
  const resetGroup = (id: string) => update((d) => (d.groups = d.groups.filter((g) => g.id !== id)));
  const attrVal = (k: string): number => (r.final as Record<string, number>)[k] ?? 0;
  // A skill listed in the draft stays visible even when no longer allowed (the check reports it).
  const inDraft = new Set([...freeIds, ...data.skills.map((s) => s.id)]);
  const rowOf = (def: SkillDef) => {
    const s = data.skills.find((x) => x.id === def.id) || { points: 0, karma: 0, spec: '', specKarma: false };
    const free: number = freeIds.includes(def.id) ? (r.magic.row?.skills?.rating ?? 0) : 0;
    const grp = def.group && groupR[def.group] ? groupR[def.group] : 0;
    const base = Math.max(free, grp);
    const invested = !!(s.points || s.karma || s.spec || base);
    return { def, s, free, grp, base, rating: base + s.points + s.karma, invested };
  };
  type Row = ReturnType<typeof rowOf>;
  const groupOf = (gid: string, rows: Row[]) => {
    const g = data.groups.find((x) => x.id === gid) || { points: 0, karma: 0 };
    const free = gid === freeGroupId ? freeGroupRating : 0;
    // A group can be bought only when all its skills are allowed (Magic or Resonance skills).
    const allowed = SKILLS.filter((s) => s.group === gid).every((s) => skillAllowed(data, s.id));
    return { gid, g, free, rating: free + g.points + g.karma, allowed, rows };
  };
  // Per category, skills in their book order; a group's skills are gathered at its first skill.
  const cats = (Object.keys(SKILL_CATEGORIES) as SkillCategory[])
    .map((cat) => {
      const rows = SKILLS.filter((d) => d.cat === cat && (inDraft.has(d.id) || skillAllowed(data, d.id))).map(rowOf);
      const blocks: Array<{ group: ReturnType<typeof groupOf> | null; rows: Row[] }> = [];
      for (const row of rows) {
        const gid = row.def.group;
        if (!gid) blocks.push({ group: null, rows: [row] });
        else if (!blocks.some((b) => b.group?.gid === gid)) blocks.push({ group: groupOf(gid, rows.filter((x) => x.def.group === gid)), rows: [] });
      }
      for (const b of blocks) if (b.group) b.rows = b.group.rows;
      return { cat, rows, blocks };
    })
    .filter((c) => c.rows.length);
  const investedCount = cats.reduce((n, c) => n + c.rows.filter((x) => x.invested).length, 0);

  const skillRow = ({ def, s, free, grp, rating, invested, base }: Row, inGroupBlock: boolean) => {
    const id = def.id;
    // In a group bought at creation: no skill points; karma and a karma specialization break the group.
    const inGroup = grp > 0;
    const broken = inGroup && (s.karma > 0 || !!s.spec);
    const pool = rating + attrVal(def.attr);
    const specHint = SKILL_SPECS[id]?.[0];
    const book = skillRef(id); // core rulebook pages show the page only
    return (
      <tr key={id} className={cx('cg-sk-row', invested ? 'cg-sk-on' : 'cg-sk-off', inGroupBlock && 'cg-sk-member', rating > 6 && 'over')}>
        <td className="cg-sk-namecell">
          {broken && (
            <span className="cg-sk-broken" title={t('Raised or specialized with karma on its own: the group is broken (SR5 p. 89)')} aria-label={t('group broken')}>
              ⚠{' '}
            </span>
          )}
          <span className="cg-sk-name">{skillLabel(def)}</span> <SkillInfo id={id} /> <span className="faint small mono">{attrShort(def.attr)}</span>
          {free > 0 && (
            <>
              {' '}
              <Badge color="magenta" title={t('Free rating from the Magic or Resonance priority')}>
                {t('{n} magic', { n: free })}
              </Badge>
            </>
          )}
        </td>
        <td>
          <PointsKarma
            points={s.points}
            karma={s.karma}
            pointsDisabled={inGroup && !s.points}
            maxPoints={inGroup ? s.points : Math.max(0, 7 - base)}
            maxKarma={Math.max(0, 7 - base)}
            onPoints={(v) => setField(id, 'points', v)}
            onKarma={(v) => setField(id, 'karma', v)}
          />
        </td>
        <td>
          <span className="row gap-s">
            <TextInput
              className="cg-spec"
              value={s.spec}
              placeholder={specHint ? t('e.g. {spec}', { spec: getLang() === 'fr' ? specHint[1] : specHint[0] }) : t('Specialization')}
              onChange={(v) =>
                update((d) => {
                  const x = ensure(d, id);
                  x.spec = v;
                  if (inGroup && v) x.specKarma = true; // no skill point on a grouped skill: 7 karma
                  prune(d);
                })
              }
            />
            {s.spec && !inGroup && (
              <label className="small muted cg-nowrap" title={t('Pay 7 karma for the specialization instead of 1 point')}>
                <input type="checkbox" checked={s.specKarma} onChange={(e) => setField(id, 'specKarma', e.target.checked)} /> 7 K
              </label>
            )}
            {s.spec && inGroup && (
              <span className="small muted cg-nowrap" title={t('In a group: the specialization is paid with karma')}>
                7 K
              </span>
            )}
          </span>
        </td>
        <td className="num-cell">
          <span className="cg-sk-rating">{rating}</span>
        </td>
        <td className="num-cell cyan" title={s.spec ? t('Rating + attribute; {n} with the specialization', { n: pool + 2 }) : t('Rating + attribute')}>
          {rating ? pool : <span className="faint">{def.def ? Math.max(0, attrVal(def.attr) - 1) : '—'}</span>}
          {s.spec && rating ? <sup className="faint">+2</sup> : null}
        </td>
        <td className="cg-sk-book">{book && <BookRef source={book.source} page={book.page} label={book.source === 'SR5' ? String(book.page) : undefined} />}</td>
        <td>{!free && (s.points || s.karma || s.spec) ? <IconButton icon="✕" title={t('Reset')} onClick={() => reset(id)} /> : null}</td>
      </tr>
    );
  };

  const groupHeader = ({ gid, g, free, rating, allowed, rows }: ReturnType<typeof groupOf>) => {
    const on = rating > 0;
    return (
      <tr key={'g:' + gid} className={cx('cg-sk-grp', on && 'on')}>
        <td className="cg-sk-namecell">
          <span className="cg-sk-grp-name" title={t('1 group point per rating, for all its skills')}>
            {t('{group} group', { group: skillGroupLabel(gid) })}
          </span>{' '}
          <span className="faint small">{tn(rows.length, '{n} skill', '{n} skills')}</span>
          {free > 0 && (
            <>
              {' '}
              <Badge color="magenta" title={t('Free rating from the Magic or Resonance priority')}>
                {t('{n} magic', { n: free })}
              </Badge>
            </>
          )}
        </td>
        <td>
          {allowed || g.points || g.karma ? (
            <PointsKarma
              points={g.points}
              karma={g.karma}
              maxPoints={Math.max(0, 6 - free - g.karma)}
              maxKarma={Math.max(0, 6 - free - g.points)}
              onPoints={(v) => setGroup(gid, 'points', v)}
              onKarma={(v) => setGroup(gid, 'karma', v)}
            />
          ) : (
            <span className="small faint">{t('not available')}</span>
          )}
        </td>
        <td></td>
        <td className="num-cell">
          <span className="cg-sk-rating">{rating}</span>
        </td>
        <td></td>
        <td></td>
        <td>{g.points || g.karma ? <IconButton icon="✕" title={t('Reset')} onClick={() => resetGroup(gid)} /> : null}</td>
      </tr>
    );
  };

  return (
    <div className="cg-step">
      <p className="cg-lead">
        {t(
          'Rating 6 maximum at creation (7 with the Aptitude quality). A specialization costs 1 skill point (or 7 karma) and gives +2 dice. Skills in a group rise together; with karma, one of them can be raised or specialized on its own, which breaks the group (skill points cannot, SR5 p. 89).'
        )}
      </p>
      <div className="row wrap cg-budget-row">
        <Budget label={t('Skill points')} used={r.spent.skillPoints} total={r.budgets.skillPoints} />
        <Budget label={t('Skill group points')} used={r.spent.groupPoints} total={r.budgets.groupPoints} />
        <Budget label={t('Karma spent')} used={r.karma.spent} total={r.karma.total} />
      </div>
      <Panel
        title={t('Active Skills')}
        pad={false}
        actions={
          <>
            <span className="small muted">{tn(investedCount, '{n} skill with a rating', '{n} skills with a rating')}</span>
            <Toggle value={investedOnly} onChange={setInvestedOnly} label={t('Invested only')} title={t('Hide the skills with no points, group, karma or specialization')} />
          </>
        }
      >
        {cats.map(({ cat, rows, blocks }) => {
          const n = rows.filter((x) => x.invested).length;
          const shown = blocks
            .map((b) => ({ ...b, rows: investedOnly ? b.rows.filter((x) => x.invested) : b.rows }))
            .filter((b) => b.rows.length || (b.group && b.group.rating > 0 && !investedOnly));
          if (investedOnly && !shown.length) return null;
          return (
            <details key={cat} className="cg-sk-cat" open>
              <summary>
                {skillCategoryLabel(cat)}{' '}
                <span className="small muted">
                  {tn(n, '{n} invested', '{n} invested')} · {rows.length}
                </span>
              </summary>
              <div className="cg-table-wrap">
                <table className="sr cg-skill-table cg-sk-table">
                  <colgroup>
                    <col className="cg-sk-c-name" />
                    <col className="cg-sk-c-pk" />
                    <col className="cg-sk-c-spec" />
                    <col className="cg-sk-c-num" />
                    <col className="cg-sk-c-num" />
                    <col className="cg-sk-c-book" />
                    <col className="cg-sk-c-x" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>{t('Skill')}</th>
                      <th>{t('Points · Karma')}</th>
                      <th>{t('Specialization')}</th>
                      <th className="right" title={t('Rating')}>
                        {t('Rtg')}
                      </th>
                      <th className="right" title={t('Rating + attribute')}>
                        {t('Pool')}
                      </th>
                      <th>{t('Book')}</th>
                      <th></th>
                    </tr>
                  </thead>
                  {shown.map((b) =>
                    b.group ? (
                      <tbody key={'g:' + b.group.gid} className={cx('cg-sk-block', b.group.rating > 0 && 'on')}>
                        {groupHeader(b.group)}
                        {b.rows.map((row) => skillRow(row, true))}
                      </tbody>
                    ) : (
                      <tbody key={b.rows[0].def.id}>{b.rows.map((row) => skillRow(row, false))}</tbody>
                    )
                  )}
                </table>
              </div>
            </details>
          );
        })}
      </Panel>
      <StepIssues issues={issues} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Knowledge + contacts
// ---------------------------------------------------------------------------
const ktypes = () => (Object.entries(KNOWLEDGE_TYPES) as Array<[KnowledgeType, string]>).map(([value, label]) => ({ value, label: t(label) as string }));

export function StepContacts({ data, update, result, issues }: StepProps) {
  const r = result;
  const setK = <K extends keyof KnowledgeRow>(id: string, k: K, v: KnowledgeRow[K]) =>
    update((d) => {
      const x = d.knowledge.find((y) => y.id === id);
      if (x) x[k] = v;
    });
  const setC = <K extends keyof ContactRow>(id: string, k: K, v: ContactRow[K]) =>
    update((d) => {
      const x = d.contacts.find((y) => y.id === id);
      if (x) x[k] = v;
    });
  return (
    <div className="cg-step">
      <div className="row wrap cg-budget-row">
        <Budget label={t('Knowledge points')} used={r.spent.knowledgePoints} total={r.budgets.knowledgePoints} title={t('(Intuition + Logic) × 2')} />
        <Budget label={t('Contact karma')} used={r.spent.contactKarma} total={r.budgets.contactKarma} title={t('Charisma × 3 free, then general karma')} />
        <Budget label={t('Karma spent')} used={r.karma.spent} total={r.karma.total} />
      </div>
      <Panel
        title={t('Knowledge & languages')}
        pad={false}
        actions={
          <>
            <Button small onClick={() => update((d) => d.knowledge.push({ id: rowId('k'), name: '', type: 'language', points: 0, karma: 0, native: true } as KnowledgeRow))}>
              + {t('Native language')}
            </Button>
            <Button small onClick={() => update((d) => d.knowledge.push({ id: rowId('k'), name: '', type: 'street', points: 1, karma: 0 } as KnowledgeRow))}>
              + {t('Knowledge')}
            </Button>
          </>
        }
      >
        <div className="cg-table-wrap">
          <table className="sr cg-skill-table">
            <thead>
              <tr>
                <th>{t('Name')}</th>
                <th>{t('Type')}</th>
                <th>{t('Points · Karma')}</th>
                <th>{t('Specialization')}</th>
                <th className="right">{t('Rating')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.knowledge.map((k) => (
                <tr key={k.id}>
                  <td>
                    <TextInput live value={k.name} placeholder={k.native ? t('e.g. English') : t('e.g. Seattle gangs')} onChange={(v) => setK(k.id, 'name', v)} />
                  </td>
                  <td>{k.native ? <Badge color="cyan">{t('Native language')}</Badge> : <Select value={k.type} options={ktypes()} onChange={(v) => setK(k.id, 'type', v)} />}</td>
                  <td>
                    {k.native ? (
                      <span className="faint small">{t('free')}</span>
                    ) : (
                      <PointsKarma
                        points={k.points}
                        karma={k.karma}
                        maxPoints={LIMITS.knowledgeMax}
                        maxKarma={LIMITS.knowledgeMax}
                        onPoints={(v) => setK(k.id, 'points', v)}
                        onKarma={(v) => setK(k.id, 'karma', v)}
                      />
                    )}
                  </td>
                  <td>{k.native ? '' : <TextInput live className="cg-spec" value={k.spec} placeholder={t('1 point')} onChange={(v) => setK(k.id, 'spec', v)} />}</td>
                  <td className="num-cell">{k.native ? 'N' : k.points + k.karma}</td>
                  <td>
                    <IconButton icon="✕" title={t('Remove')} onClick={() => update((d) => (d.knowledge = d.knowledge.filter((x) => x.id !== k.id)))} />
                  </td>
                </tr>
              ))}
              {!data.knowledge.length && (
                <tr>
                  <td colSpan={6} className="muted center">
                    {t('Start with the native language (free), then what your runner knows: streets, trades, interests, languages.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title={t('Contacts')}
        pad={false}
        className="cg-mt"
        actions={
          <Button small onClick={() => update((d) => d.contacts.push({ id: rowId('c'), name: '', connection: 2, loyalty: 2, notes: '' }))}>
            + {t('Contact')}
          </Button>
        }
      >
        <div className="cg-table-wrap">
          <table className="sr cg-skill-table">
            <thead>
              <tr>
                <th>{t('Name & role')}</th>
                <th title={t('Contact’s Connection (1-12)')}>{t('contact::Connection')}</th>
                <th title={t('What they would do for you (1-6)')}>{t('Loyalty')}</th>
                <th>{t('Notes')}</th>
                <th className="right">{t('Karma')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.contacts.map((c) => (
                <tr key={c.id}>
                  <td>
                    <TextInput live value={c.name} placeholder={t('e.g. Perrine Cabana (fixer)')} onChange={(v) => setC(c.id, 'name', v)} />
                  </td>
                  <td>
                    <NumberInput small value={c.connection} min={1} max={LIMITS.contactConnectionMax} onChange={(v) => setC(c.id, 'connection', v)} />
                  </td>
                  <td>
                    <NumberInput small value={c.loyalty} min={1} max={LIMITS.contactLoyaltyMax} onChange={(v) => setC(c.id, 'loyalty', v)} />
                  </td>
                  <td>
                    <TextInput live value={c.notes} placeholder={t('How you know each other')} onChange={(v) => setC(c.id, 'notes', v)} />
                  </td>
                  <td className="num-cell">{c.connection + c.loyalty}</td>
                  <td>
                    <IconButton icon="✕" title={t('Remove')} onClick={() => update((d) => (d.contacts = d.contacts.filter((x) => x.id !== c.id)))} />
                  </td>
                </tr>
              ))}
              {!data.contacts.length && (
                <tr>
                  <td colSpan={6} className="muted center">
                    {t('Each contact costs Connection + Loyalty in karma; Charisma × 3 are free.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title={t('Note for the GM')} className="cg-mt">
        <Field label={t('Questions, special requests, ties to the team…')}>
          <TextInput live multiline rows={3} value={data.notes} onChange={(v) => update((d) => (d.notes = v))} />
        </Field>
      </Panel>
      <StepIssues issues={issues} />
    </div>
  );
}
