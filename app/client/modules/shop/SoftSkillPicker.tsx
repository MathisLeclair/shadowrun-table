// Skill of a skillsoft, picked at purchase (shop item detail, creator gear detail): an active skill for an activesoft
// (no Magic / Resonance skill), a knowledge or language skill's name for a knowsoft / linguasoft (shared/skillsofts.ts).
import { useId } from 'react';
import { Field, Select, TextInput } from '../../lib/ui.tsx';
import { t, skillLabel, compare } from '../../lib/i18n.ts';
import { SKILLS, isMagicSkill } from '/shared/sr5.ts';
import type { SoftKind } from '/shared/skillsofts.ts';

interface SoftSkillPickerProps {
  kind: SoftKind;
  value: string;
  onChange: (v: string) => void;
  /** Knowledge / language skills to suggest (the character's). */
  suggestions?: string[];
}

export function SoftSkillPicker({ kind, value, onChange, suggestions = [] }: SoftSkillPickerProps) {
  const listId = useId();
  if (kind === 'active') {
    const opts = SKILLS.filter((s) => !isMagicSkill(s.id))
      .map((s) => ({ value: s.id, label: skillLabel(s.id) }))
      .sort((a, b) => compare(a.label, b.label));
    return (
      <Field label={t('Skill of the activesoft')}>
        <Select value={value} onChange={onChange} options={[{ value: '', label: t('— Choose —') }, ...opts]} />
      </Field>
    );
  }
  return (
    <Field label={kind === 'language' ? t('Language of the linguasoft') : t('Knowledge skill of the knowsoft')}>
      <TextInput live value={value} onChange={onChange} list={listId} placeholder={kind === 'language' ? t('e.g. Japanese') : t('e.g. Corporate Security')} />
      <datalist id={listId}>{[...new Set(suggestions)].map((s) => <option key={s} value={s} />)}</datalist>
    </Field>
  );
}
