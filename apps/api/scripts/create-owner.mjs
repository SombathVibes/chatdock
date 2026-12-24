#!/usr/bin/env node
// Creates a new team with its owner account.
//
//   pnpm create-owner <username> ["Display Name"] ["Team name"]
//   pnpm create-owner <username> --reset     # new temporary password for an existing account
//
// Prints a temporary password; you must change it on first login.

import { hash } from '@node-rs/argon2';
import { randomInt } from 'node:crypto';
import pg from 'pg';

try {
  process.loadEnvFile('.env');
} catch {}

const args = process.argv.slice(2);
const reset = args.includes('--reset');
const [rawUsername, displayNameArg, teamNameArg] = args.filter((a) => a !== '--reset');
const username = (rawUsername ?? '').trim().toLowerCase();

if (!/^[a-z0-9_.]{3,32}$/.test(username)) {
  console.error('Usage: pnpm create-owner <username> ["Display Name"] ["Team name"] [--reset]');
  console.error('Username: 3–32 characters, letters, numbers, dot or underscore.');
  process.exit(1);
}

const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
const part = () => Array.from({ length: 4 }, () => chars[randomInt(chars.length)]).join('');
const password = `${part()}-${part()}-${part()}`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const passwordHash = await hash(password);
  const existing = await client.query('select id from users where username = $1', [username]);

  if (existing.rowCount) {
    if (!reset) {
      console.error(`User "${username}" already exists. Add --reset to give it a new temporary password.`);
      process.exit(1);
    }
    const id = existing.rows[0].id;
    await client.query(`update users set password_hash = $1, must_change_password = true where id = $2`, [passwordHash, id]);
    await client.query('delete from sessions where user_id = $1', [id]);
    console.log(`\nReset "${username}". All of its sessions were logged out.`);
  } else {
    await client.query(
      `with team as (insert into teams (name) values ($4) returning id),
       person as (insert into users (username, display_name, password_hash) values ($1, $2, $3) returning id)
       insert into members (team_id, user_id, role) select team.id, person.id, 'owner' from team, person`,
      [username, displayNameArg?.trim() || username, passwordHash, teamNameArg?.trim() || 'My team'],
    );
    console.log(`\nCreated owner "${username}" in a new team.`);
  }

  console.log(`Temporary password: ${password}`);
  console.log(
    `Log in at ${process.env.WEB_ORIGIN ?? 'http://localhost:3000'} and you will be asked to choose your own password.\n`,
  );
} finally {
  await client.end();
}
