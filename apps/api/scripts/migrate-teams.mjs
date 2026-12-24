#!/usr/bin/env node
// Updates an older ChatDock database: separate teams, and one login that can be in many teams.
// Safe to run again; no chats are lost.
//
//   node scripts/migrate-teams.mjs ["Team name"] [--keep-old]
//
// --keep-old leaves the unused columns in place, so the old version keeps running until the new one
// takes over. Run it again without --keep-old afterwards.
//
// In a one-team database everything goes into one team, and the bot from TELEGRAM_BOT_TOKEN is saved
// (encrypted) as that team's bot. Run it once, before starting the new version.

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

try {
  process.loadEnvFile('.env');
} catch {}

const args = process.argv.slice(2);
const keepOld = args.includes('--keep-old');
const teamName = args.find((a) => a !== '--keep-old')?.trim() || 'My team';
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const has = async (table, column) =>
  (
    await client.query(
      'select 1 from information_schema.columns where table_schema = current_schema() and table_name = $1 and column_name = $2',
      [table, column],
    )
  ).rowCount > 0;

/** Same format as encrypt() in src/common/secret-box.ts. */
function encrypt(plain) {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error('TOKEN_ENCRYPTION_KEY is not set in .env (make one with: openssl rand -base64 32).');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(raw).digest(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

try {
  if (!(await has('users', 'id'))) throw new Error('This database is empty. Run "pnpm db:push" instead.');
  await client.query('begin');
  if (await has('teams', 'id')) {
    console.log('Teams are already in this database.');
  } else {
    await client.query(`create table teams (
      id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz not null default now())`);
    const { rows } = await client.query('insert into teams (name) values ($1) returning id', [teamName]);
    for (const table of ['users', 'channels', 'sticker_sets']) {
      await client.query(`alter table ${table} add column team_id uuid`);
      await client.query(`update ${table} set team_id = $1`, [rows[0].id]);
      await client.query(`alter table ${table} alter column team_id set not null,
        add constraint ${table}_team_id_teams_id_fk foreign key (team_id) references teams(id) on delete cascade`);
    }
    await client.query(`alter table sticker_sets drop constraint sticker_sets_pkey,
      add constraint sticker_sets_team_id_name_pk primary key (team_id, name)`);
    await client.query('create index users_team_idx on users (team_id)');

    await client.query('alter table channels add column active boolean not null default true');
    // A Facebook Page without a token was removed earlier.
    await client.query(`update channels set active = false where type = 'facebook' and not config ? 'token'`);
    await client.query('drop index channels_type_external_uq');
    await client.query('create unique index channels_team_type_external_uq on channels (team_id, type, external_id)');
    await client.query(`create unique index channels_active_uq on channels (type, external_id)
      where active and external_id not like 'biz:%'`);
    await client.query('create index messages_media_ref_idx on messages (media_ref)');

    await client.query(`create table invites (
      id uuid primary key default gen_random_uuid(),
      team_id uuid not null constraint invites_team_id_teams_id_fk references teams(id) on delete cascade,
      token_hash text not null, role text not null,
      created_by uuid not null constraint invites_created_by_users_id_fk references users(id) on delete cascade,
      expires_at timestamptz not null, created_at timestamptz not null default now())`);
    await client.query('create unique index invites_token_hash_uq on invites (token_hash)');
    await client.query('create index invites_team_idx on invites (team_id)');
    console.log(`Moved everything into the team "${teamName}".`);
  }

  // A person's role used to be on the account; now it is per team, in "members".
  if (await has('users', 'team_id')) {
    await client.query("alter table users add column if not exists permissions jsonb not null default '{}'");
    if (!(await has('members', 'team_id'))) {
      await client.query(`create table members (
        team_id uuid not null constraint members_team_id_teams_id_fk references teams(id) on delete cascade,
        user_id uuid not null constraint members_user_id_users_id_fk references users(id) on delete cascade,
        role text not null default 'agent', permissions jsonb not null default '{}', disabled_at timestamptz,
        created_at timestamptz not null default now(),
        constraint members_team_id_user_id_pk primary key (team_id, user_id))`);
      await client.query('create index members_user_idx on members (user_id)');
      await client.query(`alter table users add column last_team_id uuid
        constraint users_last_team_id_teams_id_fk references teams(id) on delete set null`);
      await client.query(`alter table sessions add column team_id uuid
        constraint sessions_team_id_teams_id_fk references teams(id) on delete set null`);
    }
    const moved = await client.query(`insert into members (team_id, user_id, role, permissions, disabled_at, created_at)
      select team_id, id, role, permissions, disabled_at, created_at from users u
      where team_id is not null and not exists (select 1 from members m where m.user_id = u.id)`);
    console.log(`People moved to "members": ${moved.rowCount}.`);
    if (keepOld) {
      await client.query('alter table users alter column team_id drop not null');
      console.log('Old columns kept. Run this again without --keep-old when the new version is running.');
    } else {
      await client.query(
        'alter table users drop column team_id, drop column role, drop column permissions, drop column disabled_at',
      );
    }
  }

  // The bot used to come from the settings file; now each team has its own in the database.
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const bots = await client.query(
    `select id, external_id, name from channels where type = 'telegram' and external_id not like 'biz:%' and active and not config ? 'token'`,
  );
  for (const bot of bots.rows) {
    if (token?.split(':')[0] === bot.external_id) {
      await client.query('update channels set config = config || $1 where id = $2', [{ token: encrypt(token) }, bot.id]);
      console.log(`Saved the bot ${bot.name}.`);
    } else {
      await client.query('update channels set active = false where id = $1', [bot.id]);
      console.log(`${bot.name} is not the bot in TELEGRAM_BOT_TOKEN, so it is now disconnected. Its chats stay.`);
    }
  }
  await client.query('commit');
  console.log('Done. TELEGRAM_BOT_TOKEN is no longer used: bots are connected on the Channels page.');
} catch (err) {
  await client.query('rollback').catch(() => {});
  console.error(`Nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
