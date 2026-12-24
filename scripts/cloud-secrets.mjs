#!/usr/bin/env node
// Copies ChatDock's settings to Vercel and Cloudflare. Values are never printed.
//
//   node scripts/cloud-secrets.mjs
//
// Reads apps/api/.env (bot and Facebook keys) and apps/api/.env.cloud.local (online settings).
// If DATABASE_URL is empty there, it asks Neon for it; Neon opens your browser to log in.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const cloudFile = `${root}apps/api/.env.cloud.local`;
const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});
const local = read(`${root}apps/api/.env`);
const cloud = read(cloudFile);

function stop(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

/** Runs a tool; `input` goes in through stdin so secrets never appear in the process list. */
function run(args, { input, cwd = root, capture = false } = {}) {
  const res = spawnSync('npx', ['--yes', ...args], {
    cwd,
    input,
    encoding: 'utf8',
    stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'ignore', capture ? 'inherit' : 'pipe'],
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
  return { ok: res.status === 0, out: res.stdout?.trim() ?? '', err: res.stderr?.trim() ?? '' };
}

/** Save an online setting on this computer (the file is ignored by git). */
function save(name, value) {
  cloud[name] = value;
  const lines = (existsSync(cloudFile) ? readFileSync(cloudFile, 'utf8') : '')
    .split('\n')
    .filter((l) => !l.startsWith(`${name}=`));
  writeFileSync(cloudFile, `${lines.join('\n').trimEnd()}\n${name}="${value}"\n`, { mode: 0o600 });
}

for (const name of ['WEB_ORIGIN', 'EDGE_URL', 'API_URL'])
  if (!cloud[name]) stop(`${name} is missing in apps/api/.env.cloud.local`);

if (!cloud.DATABASE_URL) {
  if (!cloud.NEON_PROJECT_ID) stop('Put DATABASE_URL or NEON_PROJECT_ID in apps/api/.env.cloud.local');
  console.log('Getting the database address from Neon. Your browser may open: log in and approve.');
  const branch = cloud.NEON_BRANCH_ID ? [cloud.NEON_BRANCH_ID] : [];
  const { ok, out } = run(['neonctl@9', 'connection-string', ...branch, '--project-id', cloud.NEON_PROJECT_ID, '--pooled'], {
    capture: true,
  });
  const url = out
    .split('\n')
    .find((l) => /^postgres(ql)?:\/\//.test(l.trim()))
    ?.trim();
  if (!ok || !url) stop('Neon did not give a database address. See the message above.');
  save('DATABASE_URL', url);
  console.log('✓ Database address saved');
}
if (!cloud.EDGE_SECRET) save('EDGE_SECRET', randomBytes(32).toString('hex'));

const api = {
  DATABASE_URL: cloud.DATABASE_URL,
  WEB_ORIGIN: cloud.WEB_ORIGIN,
  EDGE_URL: cloud.EDGE_URL,
  EDGE_SECRET: cloud.EDGE_SECRET,
  API_URL: cloud.API_URL,
  // "true" lets anyone create their own team.
  ALLOW_SIGNUP: cloud.ALLOW_SIGNUP === 'true' ? 'true' : 'false',
};
for (const name of [
  'FACEBOOK_APP_ID',
  'FACEBOOK_APP_SECRET',
  'FACEBOOK_VERIFY_TOKEN',
  'TOKEN_ENCRYPTION_KEY',
]) {
  if (local[name]?.trim()) api[name] = local[name].trim();
  else console.log(`- ${name} is empty in apps/api/.env: skipped`);
}

let failed = 0;
function report(where, name, { ok, err }) {
  console.log(`${ok ? '✓' : '✗'} ${where}: ${name}`);
  if (!ok) {
    failed++;
    console.error(err.split('\n').slice(-3).join('\n'));
  }
}
const vercel = (project, name, value) =>
  report(
    `Vercel ${project}`,
    name,
    run(
      ['vercel@69', 'env', 'add', name, '--environment', 'production', '--project', project, '--sensitive', '--force', '--yes'],
      {
        input: value,
      },
    ),
  );

for (const [name, value] of Object.entries(api)) vercel('chatdock-api', name, value);
vercel('chatdock-web', 'API_INTERNAL_URL', cloud.API_URL);
for (const name of ['EDGE_SECRET', 'WEB_ORIGIN']) {
  report('Cloudflare', name, run(['wrangler@4', 'secret', 'put', name], { input: cloud[name], cwd: `${root}apps/edge` }));
}
if (failed) stop(`${failed} setting(s) could not be saved.`);
console.log('\n✓ All settings are saved. You can go back to the chat.');
