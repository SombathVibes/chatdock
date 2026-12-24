# ChatDock

One inbox for Telegram groups and Facebook Pages. Many teams can use one copy: each has its own people,
Telegram bot, Facebook Pages and chats, and sees nothing of the others.

```
apps/api   NestJS on Fastify (SWC build): Telegram bots (long polling), Postgres via Drizzle, Socket.IO live updates
apps/web   Next.js inbox UI: light/dark, instant sending, cached threads, keyboard shortcuts
```

### Performance

Fastify instead of Express, gzip, prepared SQL statements, and paginated messages
(50 per page, loading older ones as you scroll up). Local benchmark (50 connections, 50 chats, 5,000 messages):

| Endpoint | Express | Fastify |
|---|---|---|
| `GET /api/health` | 34,981 req/s | 60,576 req/s |
| `GET /api/conversations` | 2,449 req/s · 15.3 KB | 2,717 req/s · 2.3 KB |
| `GET /api/conversations/:id/messages` | 1,886 req/s · 32 KB | 2,862 req/s · 2.2 KB |

The API compiles with SWC in about 50 ms; `tsc` still type-checks in the background.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| ⌘K / Ctrl+K | Search conversations |
| Alt+↑ / Alt+↓ | Previous / next conversation |
| Enter / Shift+Enter | Send / new line |
| Esc | Clear search, close details, close chat |

## Run locally

Needs Node 22+, pnpm and Docker.

```bash
pnpm install
pnpm db:up        # Postgres in Docker on localhost:5434
pnpm db:push      # create/update tables from apps/api/src/db/schema.ts
pnpm create-owner <username> "Your Name" "Team name"   # prints a temporary password
pnpm dev          # API on :3001, web on :3000
```

Open http://localhost:3000, log in with the temporary password, and choose your own.
Forgot it? `pnpm create-owner <username> --reset`.

## Who can use the app

No email: just a username and password (usernames are unique). One account can be in many teams, with a different
role in each. Switch teams in the **Account menu**; people, bots, Pages and chats are never shared between teams.

- **New team:** `pnpm create-owner`, or anyone at `/signup` when `ALLOW_SIGNUP=true` (off by default).
- **Another team:** an owner can click **Account menu → New team** at any time, also when sign-up is off.
- **Join a team:** an owner or admin makes a one-time invite link in **Account menu → People and invites**. It works
  for 2 days, for a new account or one that exists.
- **New owner:** an owner chooses **Owner** when making the invite link. To give a customer their own team: create the
  team, invite the customer as Owner, then click **Leave this team**.

| Role | Can do |
|---|---|
| Owner | Everything, including adding admins and other owners |
| Admin | Read, reply, connect channels, invite/disable/reset agents |
| Agent | Read and reply |

These are the starting points. In **Account menu → People and invites**, the sliders button next to a person switches single
features on or off: reply, send files/voice/stickers, edit sticker sets, manage channels, manage agents (admins only).
Owners can change admins and agents; admins can change agents, and only features they have themselves.

- Invited people choose their own username and password. Resetting a password gives a temporary one, shown once.
- Disabling someone closes that team for them; their other teams stay open.
- Only a person who is in no other team can get a password reset from an owner or admin. Others change it themselves,
  or the server's owner runs `pnpm create-owner <username> --reset`.
- Disabling an account or resetting its password logs that person out immediately, live connection included.
- Each reply records who sent it ("QA Owner · 14:05").
- Sessions: random token in an httpOnly, SameSite=Lax cookie, stored only as a SHA-256 hash; 30 days, extended while in use.
- Passwords: argon2id. Login is limited to 5 tries per minute per IP and username.
- In development both apps listen on 127.0.0.1 only, so nobody else on your network can reach them.
- The browser talks only to the web app; it forwards `/api` and `/socket.io` to the API (`next.config.ts`).

**Production:** serve over HTTPS (the cookie is `Secure` when `NODE_ENV=production`), put the API behind
the same domain, and set `HOST`, `WEB_ORIGIN` and `TRUST_PROXY` in `apps/api/.env`.

## Update an older copy

Needed once after updating a copy from before December 2026. Stop ChatDock, then once:

```bash
cd apps/api && node scripts/migrate-teams.mjs "Team name" && pnpm db:push
```

If the copy had no teams yet, all people, chats and the bot from `TELEGRAM_BOT_TOKEN` move into that team.

## Connect Telegram

1. In Telegram, message **@BotFather** → `/newbot` → copy the token.
2. Still in @BotFather: `/setprivacy` → pick your bot → **Disable** (so it sees every group message).
3. In ChatDock, open **Channels → Connect Telegram bot** and paste the token. It is saved encrypted
   (`TOKEN_ENCRYPTION_KEY` in `apps/api/.env` must be set). Each team connects its own bot.
4. Add the bot to a group (or send it a private message) and write something. It appears in the inbox instantly; replies you send go back to Telegram as the bot.

To answer from your own Telegram account instead of the bot, see [docs/telegram-personal-account.md](docs/telegram-personal-account.md).

If you added the bot to a group **before** disabling privacy mode, remove it and add it again.

No public URL is needed: long polling works from localhost.

## API

All routes need a login except `/api/health`, login, sign-up, invites and the platform webhooks. Every route works only
on the logged-in person's own team; another team's ids answer "not found".

| Method | Path | |
|---|---|---|
| POST | `/api/auth/login` | `{ username, password }` → sets the session cookie |
| POST | `/api/auth/logout` | Ends this session |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/password` | `{ currentPassword, newPassword }` |
| POST | `/api/auth/signup` | `{ teamName, displayName, username, password }` → new team (needs `ALLOW_SIGNUP=true`) |
| POST | `/api/auth/invite/check`, `/api/auth/invite/accept` | `{ token, … }` open or use an invite link |
| POST | `/api/auth/invite/login`, `/api/auth/invite/join` | Use an invite link with an existing account / the logged-in one |
| GET/POST | `/api/teams` | Own teams with unread counts / new team `{ name }` |
| POST | `/api/teams/:id/open`, `/api/teams/leave` | Switch to a team / leave the open one |
| GET | `/api/users` | Team list (owner, admin) |
| GET/POST | `/api/invites` | Unused invite links / new one `{ role }` |
| DELETE | `/api/invites/:id` | Cancel an invite link |
| PATCH | `/api/users/:id` | `{ displayName?, role?, disabled?, permissions? }`, e.g. `{ "permissions": { "reply": false } }` |
| POST | `/api/users/:id/reset-password` | New temporary password |
| GET | `/api/channels` | The team's connected accounts |
| POST/DELETE | `/api/channels/telegram/bot` | Connect `{ token }` / disconnect the team's bot |
| GET | `/api/conversations` | All conversations, newest first |
| GET | `/api/conversations/:id/messages` | Newest 50 messages; `?before=<messageId>&limit=` for older pages |
| POST | `/api/conversations/:id/messages` | `{ "text": "..." }` send a reply |
| POST | `/api/conversations/:id/read` | Reset unread count |
| GET | `/api/media/telegram/:fileId` | Proxy for Telegram photos/files |

Socket.IO events: `message:new` `{ conversation, message }`, `conversation:read` `{ conversationId }`,
`channels:changed`, `access:changed` `{ userId }`.

## Next steps

- Facebook Pages: Meta App Review, so anyone can message them (setup: `docs/facebook-setup.md`)
- Assign conversations to team members
- Send photos/files, quick replies, search
- Plans and payment
- Queue outgoing messages (Redis/BullMQ)
