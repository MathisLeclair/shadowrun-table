// Version of the running app, shown in Settings and /admin and returned by /api/health (bug reports, « which build is
// live? »). The version is package.json's: a release tag vX.Y.Z must match it (.github/workflows/release.yml checks).
// The commit comes from SR_COMMIT (set by the Docker build: the image has no .git), else from git in a checkout.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from '../store.ts';

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

function readCommit(): string {
  const env = String(process.env.SR_COMMIT || '').trim();
  if (env) return /^[0-9a-f]{7,40}$/i.test(env) ? env.slice(0, 7).toLowerCase() : '';
  try {
    const out = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: ROOT, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    const sha = out.toString().trim();
    return /^[0-9a-f]{7}$/.test(sha) ? sha : '';
  } catch {
    return ''; // no git, not a checkout
  }
}

export interface AppVersion {
  /** package.json version, e.g. « 1.0.0 ». */
  version: string;
  /** Short commit of the build, '' when unknown. */
  commit: string;
}

export const APP_VERSION: AppVersion = { version: readVersion(), commit: readCommit() };
