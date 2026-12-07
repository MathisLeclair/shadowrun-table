// « Version 0.9.0 (abc1234) · Release notes » line, read once from /api/health (server/lib/version.ts).
// Shown at the bottom of Settings and in the /admin header, so a bug report can say which build it is about.
import { useEffect, useState } from 'react';
import { t } from '../../lib/i18n.ts';
import './core.css';

const RELEASES_URL = 'https://github.com/MathisLeclair/shadowrun-table/releases';

interface VersionReply {
  version?: string;
  commit?: string;
}

let cached: Promise<VersionReply> | null = null;
function loadVersion(): Promise<VersionReply> {
  cached ??= fetch('/api/health', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<VersionReply>) : {}))
    .catch(() => {
      cached = null; // retry on the next mount
      return {};
    });
  return cached;
}

export default function AppVersion({ className = '' }: { className?: string }) {
  const [v, setV] = useState<VersionReply | null>(null);
  useEffect(() => {
    let live = true;
    loadVersion().then((r) => live && setV(r));
    return () => {
      live = false;
    };
  }, []);
  if (!v?.version) return null;
  const label = v.commit ? `${v.version} (${v.commit})` : v.version;
  return (
    <div className={`core-version muted small ${className}`}>
      <span>{t('Version {v}', { v: label })}</span>
      {' · '}
      <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
        {t('Release notes')}
      </a>
    </div>
  );
}
