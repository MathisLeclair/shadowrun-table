// Wizard steps: Compétences (active skills, groups, specializations) and Contacts & connaissances.
import { useState } from 'react';
import { Button, Select, TextInput, NumberInput, Badge, Panel, IconButton, Field, Toggle, cx } from '../../lib/ui.tsx';
import { SKILLS, SKILL_GROUPS, SKILL_CATEGORIES, type SkillDef, type SkillCategory } from '/shared/sr5.ts';
import { t, tn, getLang, attrShort, skillLabel, skillGroupLabel, skillCategoryLabel } from '../../lib/i18n.ts';
import { KNOWLEDGE_TYPES, skillAllowed, rowId, LIMITS } from '/shared/chargen.ts';
import { Budget, PointsKarma, StepIssues } from './common.tsx';
import type { DraftData, KnowledgeType } from '../../../shared/types.ts';
import type { StepProps } from './types.ts';
import { SkillRef } from '../books/BookRef.tsx';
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
  // Every skill is listed: a row with nothing bought is dropped from the draft.
  const prune = (d: DraftData) => (d.skills = d.skills.filter((x) => x.points || x.karma || x.spec || freeIds.includes(x.id)));
  const setField = <K extends keyof SkillRow>(id: string, k: K, v: SkillRow[K]) =>
    update((d) => {
      ensure(d, id)[k] = v;
      prune(d);
    });
  const reset = (id: string) => update((d) => (d.skills = d.skills.filter((s) => s.id !== id)));
  const groupOpts = [
    { value: '', label: t('+ Add a group…') },
    ...Object.keys(SKILL_GROUPS)
      .filter((gid) => !data.groups.some((g) => g.id === gid) && SKILLS.filter((s) => s.group === gid).every((s) => skillAllowed(data, s.id)))
      .map((value) => ({ value, label: skillGroupLabel(value) as string })),
  ];
  const attrVal = (k: string): number => (r.final as Record<string, number>)[k] ?? 0;
  // A skill listed in the draft stays visible even when no longer allowed (the check reports it).
  const inDraft = new Set([...freeIds, ...data.skills.map((s) => s.id)]);
  const rowOf = (def: SkillDef) => {
    const s = data.skills.find((x) => x.id === def.id) || {
      points: 0,
      karma: 0,
      spec: '',
      specKarma: false,
    };
    const free: number = freeIds.includes(def.id) ? (r.magic.row?.skills?.rating ?? 0) : 0;
    const grp = def.group && groupR[def.group] ? groupR[def.group] : 0;
    const base = Math.max(free, grp);
    const invested = !!(s.points || s.karma || s.spec || base);
    return {
      def,
      s,
      free,
      grp,
      base,
      rating: base + s.points + s.karma,
      invested,
    };
  };
  const cats = (Object.keys(SKILL_CATEGORIES) as SkillCategory[])
    .map((cat) => ({
      cat,
      rows: SKILLS.filter((d) => d.cat === cat && (inDraft.has(d.id) || skillAllowed(data, d.id))).map(rowOf),
    }))
    .filter((c) => c.rows.length);
  const investedCount = cats.reduce((n, c) => n + c.rows.filter((x) => x.invested).length, 0);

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
        {cats.map(({ cat, rows }) => {
          const shown = investedOnly ? rows.filter((x) => x.invested) : rows;
          const n = rows.filter((x) => x.invested).length;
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
                    <col className="cg-sk-c-x" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>{t('Skill')}</th>
                      <th>{t('Points · Karma')}</th>
                      <th>{t('Specialization')}</th>
                      <th className="right">{t('Rating')}</th>
                      <th className="right" title={t('Rating + attribute')}>
                        {t('Pool')}
                      </th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(({ def, s, free, grp, base, rating, invested }) => {
                      const id = def.id;
                      // In a group bought at creation: no skill points; karma and a karma specialization break the group.
                      const inGroup = grp > 0;
                      const broken = inGroup && (s.karma > 0 || !!s.spec);
                      const pool = rating + attrVal(def.attr);
                      return (
                        <tr key={id} className={cx(invested ? 'cg-sk-on' : 'cg-sk-off', rating > 6 && 'over')}>
                          <td>
                            <div>
                              <span className="cg-sk-name">{skillLabel(def)}</span> <SkillInfo id={id} /> <span className="faint small mono">{attrShort(def.attr)}</span>
                            </div>
                            <div className="cg-sk-sub">
                              <SkillRef id={id} />
                              {free || grp ? free ? <Badge color="magenta">{t('{n} magic', { n: free })}</Badge> : <Badge color="cyan">{t('{n} group', { n: grp })}</Badge> : null}
                              {def.group && (
                                <>
                                  {' '}
                                  <span className="faint small">{skillGroupLabel(def.group)}</span>
                                  {broken && (
                                    <>
                                      {' '}
                                      <Badge color="amber" title={t('Raised or specialized with karma on its own: the group is broken (SR5 p. 89)')}>
                                        {t('group broken')}
                                      </Badge>
                                    </>
                                  )}
                                </>
                              )}
                            </div>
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
                                placeholder={
                                  SKILL_SPECS[id]?.[0]
                                    ? t('e.g. {spec}', {
                                        spec: getLang() === 'fr' ? SKILL_SPECS[id][0][1] : SKILL_SPECS[id][0][0],
                                      })
                                    : t('Specialization')
                                }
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
                            <strong>{rating}</strong>
                          </td>
                          <td className="num-cell cyan">
                            {rating ? pool : <span className="faint">{def.def ? Math.max(0, attrVal(def.attr) - 1) : '—'}</span>}
                            {s.spec ? <span className="faint small"> ({pool + 2})</span> : ''}
                          </td>
                          <td>{!free && (s.points || s.karma || s.spec) ? <IconButton icon="✕" title={t('Reset')} onClick={() => reset(id)} /> : null}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
      </Panel>

      <Panel title={t('Skill Groups')} pad={false} className="cg-mt">
        <table className="sr cg-skill-table">
          <tbody>
            {data.groups.map((g) => {
              const free: number = g.id === r.magic.freeGroupId ? r.magic.row?.group?.rating || 0 : 0;
              const rating = free + g.points + g.karma;
              return (
                <tr key={g.id}>
                  <td>
                    <strong>{skillGroupLabel(g.id)}</strong>
                    <div className="small faint">
                      {SKILLS
                        .filter((s) => s.group === g.id)
                        .map((s) => skillLabel(s))
                        .join(', ')}
                    </div>
                  </td>
                  <td className="mono small">{free ? <Badge color="magenta">{t('{n} magic', { n: free })}</Badge> : ''}</td>
                  <td>
                    <PointsKarma
                      points={g.points}
                      karma={g.karma}
                      maxPoints={6}
                      maxKarma={6}
                      onPoints={(v) =>
                        update((d) => {
                          const x = d.groups.find((y) => y.id === g.id);
                          if (x) x.points = v;
                        })
                      }
                      onKarma={(v) =>
                        update((d) => {
                          const x = d.groups.find((y) => y.id === g.id);
                          if (x) x.karma = v;
                        })
                      }
                    />
                  </td>
                  <td className="num-cell">
                    <strong>{rating}</strong>
                  </td>
                  <td>{!free && <IconButton icon="✕" title={t('Remove')} onClick={() => update((d) => (d.groups = d.groups.filter((x) => x.id !== g.id)))} />}</td>
                </tr>
              );
            })}
            {r.magic.freeGroupId && !data.groups.some((g) => g.id === r.magic.freeGroupId) && (
              <tr>
                <td>
                  <strong>{skillGroupLabel(r.magic.freeGroupId)}</strong>
                </td>
                <td>
                  <Badge color="magenta">{t('{n} magic', { n: r.magic.row?.group?.rating })}</Badge>
                </td>
                <td>
                  <Button small variant="ghost" onClick={() => update((d) => d.groups.push({ id: r.magic.freeGroupId, points: 0, karma: 0 }))}>
                    {t('Raise')}
                  </Button>
                </td>
                <td className="num-cell">
                  <strong>{r.magic.row?.group?.rating}</strong>
                </td>
                <td></td>
              </tr>
            )}
            {!data.groups.length && !r.magic.freeGroupId && (
              <tr>
                <td colSpan={5} className="muted center">
                  {t('A group costs 1 group point per rating for all its skills.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="cg-pad">
          <Select className="cg-add-select" value="" options={groupOpts} onChange={(v) => v && update((d) => d.groups.push({ id: v, points: 1, karma: 0 }))} />
        </div>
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
