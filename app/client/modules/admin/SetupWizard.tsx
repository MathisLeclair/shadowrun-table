// First-run setup wizard (/setup, issue #207; server: server/lib/setup.ts). A server with no table sends its first
// visitor here: language → access (setup code from the console + administrator password, or the existing
// administrator password) → first table → review → done (player link, open the table as GM).
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, Select, LangSwitch, copyText } from '../../lib/ui.tsx';
import { api, setTableToken, type ServerError } from '../../lib/net.ts';
import { toast, useLang } from '../../lib/ui-store.ts';
import { t, tk, getLang } from '../../lib/i18n.ts';
import { slugify, LANG_LABEL, packLabel } from './common.tsx';
import type { AdminPack } from './types.ts';

interface SetupInfo {
  needed: boolean;
  /** 'none': setup code + new admin password; 'env' / 'stored': the existing admin password. */
  admin: 'env' | 'stored' | 'none';
  adminPasswordMin: number;
  packs: AdminPack[];
  langs: string[];
}
interface SetupDone {
  slug: string;
  url: string;
  token: string;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/; // server/lib/tables.ts SLUG_RE
const GM_PASSWORD_MIN = 6;
const STEPS = ['access', 'table', 'review'] as const;
type Step = 'welcome' | (typeof STEPS)[number];

/** What each starting content gives (server ids: server/lib/tables.ts PACKS). */
const PACK_HINT: Record<string, string> = {
  blank: tk('An empty campaign with a generic bestiary: write your own story.'),
  'project-lazarus': tk('A complete campaign, ready to play: acts, NPCs, maps and handouts (written in French).'),
};
/** Server refusals that belong to the access step (the rest are about the table). */
const ACCESS_ERRORS = new Set([
  'Wrong setup code: copy it from the server console',
  'Wrong administrator password',
  'The administrator password must be at least {n} characters long',
  'Too many attempts: try again in a few minutes',
]);

export default function SetupWizard({ onLang }: { onLang: (l: string) => void }) {
  const lang = useLang();
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [step, setStep] = useState<Step>('welcome');
  const [code, setCode] = useState('');
  const [adminPw, setAdminPw] = useState('');
  const [adminPw2, setAdminPw2] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [pack, setPack] = useState('blank');
  const [tableLang, setTableLang] = useState<string>(getLang());
  const [langTouched, setLangTouched] = useState(false);
  const [gmPw, setGmPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<SetupDone | null>(null);

  useEffect(() => {
    api<SetupInfo>('/api/setup')
      .then(setInfo)
      .catch((e: Error) => setLoadErr(e.message));
  }, []);
  useEffect(() => {
    document.title = t('Setup — Shadowrun');
    if (!langTouched) setTableLang(getLang()); // the table speaks the wizard's language unless picked
  }, [lang, langTouched]);

  const card = (children: ReactNode, wide = false) => (
    <div className="login">
      <div className={`login-card setup-card${wide ? ' setup-wide' : ''}`}>
        <LangSwitch className="login-lang" value={lang} onChange={onLang} />
        <div className="login-logo">
          <div className="logo-mark"></div>
          <div>
            <h1>Shadowrun</h1>
            <div className="muted">{t('Server setup')}</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );

  if (loadErr) return card(<div className="error">{loadErr}</div>);
  if (!info) return card(<div className="muted">{t('Loading…')}</div>);
  if (done) return card(<Done done={done} />);
  if (!info.needed)
    return card(
      <>
        <p>{t('This server is already set up.')}</p>
        <a className="btn btn-primary" href="/">
          {t('Go to the tables')}
        </a>
        <a className="login-switch muted small" href="/admin">
          {t('Server administration')}
        </a>
      </>,
    );

  const newAdmin = info.admin === 'none';
  const slugValue = slug || slugify(name);
  const accessOk = newAdmin ? code.trim().length > 0 && adminPw.length >= info.adminPasswordMin && adminPw === adminPw2 : adminPw.length > 0;
  const tableOk = name.trim().length > 0 && SLUG_RE.test(slugValue) && gmPw.length >= GM_PASSWORD_MIN && info.packs.some((p) => p.id === pack);
  const packOf = info.packs.find((p) => p.id === pack);

  const progress = step !== 'welcome' && (
    <div className="setup-steps muted small">{t('Step {n} of {total}', { n: STEPS.indexOf(step) + 1, total: STEPS.length })}</div>
  );
  const next = (to: Step) => (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setStep(to);
  };

  const create = async () => {
    setErr('');
    setBusy(true);
    try {
      const r = await api<SetupDone>('/api/setup', {
        method: 'POST',
        body: { code, adminPassword: adminPw, table: { name: name.trim(), slug: slugValue, pack, lang: tableLang, gmPassword: gmPw } },
      });
      setDone(r);
    } catch (e) {
      const se = e as ServerError;
      setErr(se.message);
      if (se.key && ACCESS_ERRORS.has(se.key)) setStep('access');
      else if (se.status !== 409 || se.key !== 'This server is already set up') setStep('table');
      else api<SetupInfo>('/api/setup').then(setInfo).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  if (step === 'welcome')
    return card(
      <form className="col setup-body" onSubmit={next('access')}>
        <h2 className="setup-title">{t('Welcome')}</h2>
        <p>{t('This server has no table yet. Three short steps and your table is ready:')}</p>
        <ol className="setup-list">
          <li>{t('secure the server with an administrator password;')}</li>
          <li>{t('create your first table (your campaign);')}</li>
          <li>{t('check and confirm.')}</li>
        </ol>
        <p className="muted small">{t('Pick the language of the interface at the top right first.')}</p>
        <Button variant="primary" type="submit" autoFocus>
          {t('Start')}
        </Button>
      </form>,
    );

  if (step === 'access')
    return card(
      <form className="col setup-body" onSubmit={next('table')}>
        {progress}
        <h2 className="setup-title">{t('Server access')}</h2>
        {newAdmin ? (
          <>
            <Field label={t('Setup code')} hint={t('Printed in the console (terminal) where the server was started, e.g. ABCD-EFGH. It proves you run this server.')}>
              <input className="input mono" value={code} maxLength={20} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} autoFocus />
            </Field>
            <Field label={t('Administrator password')} hint={t('{n} characters minimum. It opens /admin: tables, backups, rulebooks. Keep it safe.', { n: info.adminPasswordMin })}>
              <input className="input" type="password" autoComplete="new-password" value={adminPw} onChange={(e) => setAdminPw(e.target.value)} />
            </Field>
            <Field label={t('Administrator password (again)')}>
              <input className="input" type="password" autoComplete="new-password" value={adminPw2} onChange={(e) => setAdminPw2(e.target.value)} />
            </Field>
            {adminPw2 && adminPw !== adminPw2 && <div className="error small">{t('The two passwords differ.')}</div>}
          </>
        ) : (
          <Field
            label={t('Administrator password')}
            hint={info.admin === 'env' ? t('Set by the server\'s SR_ADMIN_PASSWORD variable.') : t('The administrator password already set on this server.')}
          >
            <input className="input" type="password" autoComplete="current-password" value={adminPw} onChange={(e) => setAdminPw(e.target.value)} autoFocus />
          </Field>
        )}
        {err && <div className="error">{err}</div>}
        <div className="setup-actions">
          <Button type="button" variant="ghost" onClick={() => setStep('welcome')}>
            {t('Back')}
          </Button>
          <Button variant="primary" type="submit" disabled={!accessOk}>
            {t('Next')}
          </Button>
        </div>
      </form>,
    );

  if (step === 'table')
    return card(
      <form className="col setup-body" onSubmit={next('review')}>
        {progress}
        <h2 className="setup-title">{t('Your first table')}</h2>
        <p className="muted small">{t('A table is one campaign: its GM, players, characters, maps and story. You can add more tables later in /admin.')}</p>
        <Field label={t('Table name')}>
          <input
            className="input"
            value={name}
            maxLength={80}
            placeholder={t('e.g. Shadows of Lyon')}
            autoFocus
            onChange={(e) => {
              setName(e.target.value);
              if (!slugTouched) setSlug(slugify(e.target.value));
            }}
          />
        </Field>
        <Field label={t('Identifier (address)')} hint={slugValue ? t('Address: {url}', { url: `${location.origin}/t/${slugValue}/` }) : t('Lowercase letters, digits and dashes')}>
          <input
            className="input mono"
            value={slug}
            maxLength={40}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
          />
        </Field>
        {slugValue && !SLUG_RE.test(slugValue) && <div className="error small">{t('Lowercase letters, digits and dashes')}</div>}
        <Field label={t('Starting content')} hint={PACK_HINT[pack] ? t(PACK_HINT[pack]) : undefined}>
          <Select value={pack} options={info.packs.map((p) => ({ value: p.id, label: packLabel(p) }))} onChange={(v) => setPack(v)} />
        </Field>
        <Field label={t('Table language')} hint={t('Default language for the players; each one can switch.')}>
          <Select
            value={tableLang}
            options={info.langs.map((l) => ({ value: l, label: LANG_LABEL[l] || l }))}
            onChange={(v) => {
              setLangTouched(true);
              setTableLang(v);
            }}
          />
        </Field>
        <Field label={t('GM password')} hint={t('{n} characters minimum. You log in as GM with it; you can change it later in Settings.', { n: GM_PASSWORD_MIN })}>
          <input className="input" type="text" autoComplete="off" value={gmPw} onChange={(e) => setGmPw(e.target.value)} />
        </Field>
        {err && <div className="error">{err}</div>}
        <div className="setup-actions">
          <Button type="button" variant="ghost" onClick={() => setStep('access')}>
            {t('Back')}
          </Button>
          <Button variant="primary" type="submit" disabled={!tableOk}>
            {t('Next')}
          </Button>
        </div>
      </form>,
    );

  // review
  return card(
    <div className="col setup-body">
      {progress}
      <h2 className="setup-title">{t('Check and create')}</h2>
      <dl className="setup-summary">
        <dt>{t('Administrator password')}</dt>
        <dd>{newAdmin ? t('new, {n} characters', { n: adminPw.length }) : t('existing one')}</dd>
        <dt>{t('Table name')}</dt>
        <dd>{name.trim()}</dd>
        <dt>{t('Address')}</dt>
        <dd className="mono">{`${location.origin}/t/${slugValue}/`}</dd>
        <dt>{t('Starting content')}</dt>
        <dd>{packOf ? packLabel(packOf) : pack}</dd>
        <dt>{t('Table language')}</dt>
        <dd>{LANG_LABEL[tableLang] || tableLang}</dd>
      </dl>
      {err && <div className="error">{err}</div>}
      <div className="setup-actions">
        <Button type="button" variant="ghost" onClick={() => setStep('table')} disabled={busy}>
          {t('Back')}
        </Button>
        <Button variant="primary" onClick={create} disabled={busy || !accessOk || !tableOk}>
          {busy ? t('Creating…') : t('Create the table')}
        </Button>
      </div>
    </div>,
  );
}

function Done({ done }: { done: SetupDone }) {
  const playerUrl = `${location.origin}${done.url}`;
  const open = () => {
    setTableToken(done.slug, done.token);
    location.href = done.url;
  };
  return (
    <div className="col setup-body">
      <h2 className="setup-title">{t('Your table is ready')}</h2>
      <p>{t('Send this link to your players: they join with their name (and a PIN if they want one).')}</p>
      <div className="setup-link">
        <span className="mono">{playerUrl}</span>
        <Button
          small
          onClick={async () => {
            const ok = await copyText(playerUrl);
            toast(ok ? t('Link copied') : t('Copy failed: select the link and copy it by hand'), ok ? 'success' : 'error');
          }}
        >
          {t('Copy')}
        </Button>
      </div>
      <p className="muted small">{t('Server administration (more tables, backups, rulebooks) is at /admin, with the administrator password.')}</p>
      <Button variant="primary" onClick={open} autoFocus>
        {t('Open my table as GM')}
      </Button>
    </div>
  );
}
