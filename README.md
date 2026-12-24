# DL Chat

One inbox for Telegram groups and Facebook Pages.

```
apps/api   NestJS on Fastify (SWC build): Telegram bot (long polling), Postgres via Drizzle, Socket.IO live updates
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
pnpm create-owner <username> "Your Name"   # prints a temporary password
pnpm dev          # API on :3001, web on :3000
```

Open http://localhost:3000, log in with the temporary password, and choose your own.
Forgot it? `pnpm create-owner <username> --reset`.

## Who can use the app

Only accounts created inside the app. There is no public sign-up and no email: just a username and password.

| Role | Can do |
|---|---|
| Owner | Everything, including adding admins and other owners |
| Admin | Read, reply, add/disable/reset agents |
| Agent | Read and reply |

- Add people in **Account menu → Team**. They get a temporary password (shown once) and must choose their own on first login.
- Disabling an account or resetting its password logs that person out immediately, live connection included.
- Each reply records who sent it ("QA Owner · 14:05").
- Sessions: random token in an httpOnly, SameSite=Lax cookie, stored only as a SHA-256 hash; 30 days, extended while in use.
- Passwords: argon2id. Login is limited to 5 tries per minute per IP and username.
- In development both apps listen on 127.0.0.1 only, so nobody else on your network can reach them.
- The browser talks only to the web app; it forwards `/api` and `/socket.io` to the API (`next.config.ts`).

**Production:** serve over HTTPS (the cookie is `Secure` when `NODE_ENV=production`), put the API behind
the same domain, and set `HOST`, `WEB_ORIGIN` and `TRUST_PROXY` in `apps/api/.env`.

## Connect Telegram

1. In Telegram, message **@BotFather** → `/newbot` → copy the token.
2. Still in @BotFather: `/setprivacy` → pick your bot → **Disable** (so it sees every group message).
3. Put the token in `apps/api/.env`:
   ```
   TELEGRAM_BOT_TOKEN=123456:ABC...
   ```
4. Restart `pnpm dev`. The log should say `Telegram bot @yourbot is polling for messages`.
5. Add the bot to a group (or send it a private message) and write something. It appears in the inbox instantly; replies you send go back to Telegram as the bot.

To answer from your own Telegram account instead of the bot, see [docs/telegram-personal-account.md](docs/telegram-personal-account.md).

If you added the bot to a group **before** disabling privacy mode, remove it and add it again.

No public URL is needed: long polling works from localhost.

## API

All routes need a login except `/api/health` and `/api/auth/login`.

| Method | Path | |
|---|---|---|
| POST | `/api/auth/login` | `{ username, password }` → sets the session cookie |
| POST | `/api/auth/logout` | Ends this session |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/password` | `{ currentPassword, newPassword }` |
| GET/POST | `/api/users` | Team list / add member (owner, admin) |
| PATCH | `/api/users/:id` | `{ displayName?, role?, disabled? }` |
| POST | `/api/users/:id/reset-password` | New temporary password |
| GET | `/api/channels` | Connected accounts |
| GET | `/api/conversations` | All conversations, newest first |
| GET | `/api/conversations/:id/messages` | Newest 50 messages; `?before=<messageId>&limit=` for older pages |
| POST | `/api/conversations/:id/messages` | `{ "text": "..." }` send a reply |
| POST | `/api/conversations/:id/read` | Reset unread count |
| GET | `/api/media/telegram/:fileId` | Proxy for Telegram photos/files |

Socket.IO events: `message:new` `{ conversation, message }`, `conversation:read` `{ conversationId }`.

## Next steps

- Facebook Pages: Meta App Review, so anyone can message them (setup: `docs/facebook-setup.md`)
- Assign conversations to team members
- Send photos/files, quick replies, search
- Encrypt channel secrets, queue outgoing messages (Redis/BullMQ)
