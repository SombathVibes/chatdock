# Run ChatDock online (Vercel + Cloudflare + Neon)

| Part | Folder | Runs on |
| --- | --- | --- |
| Website | `apps/web` | Vercel project `chatdock-web` |
| API | `apps/api` | Vercel project `chatdock-api` |
| Live updates and files | `apps/edge` | Cloudflare worker `chatdock-edge` |
| Database | | Neon Postgres |

On your own computer nothing changes: with `EDGE_URL` empty, ChatDock uses Socket.IO, the local
disk and Telegram polling.

## First setup

1. Log in: `npx vercel login` and `npx wrangler login`. Create a Neon project (Singapore).
2. Create two Vercel projects. Set their **Root Directory** to `apps/api` and `apps/web`.
3. In `apps/edge`, run `pnpm run deploy`. It prints the worker's address.
4. Create `apps/api/.env.cloud.local` (ignored by git):

   ```
   WEB_ORIGIN=https://<web project>.vercel.app
   API_URL=https://<api project>.vercel.app
   EDGE_URL=https://<worker>.workers.dev
   # true = anyone can create a team at /signup
   ALLOW_SIGNUP=false
   NEON_PROJECT_ID=<id>
   NEON_BRANCH_ID=<id>
   ```

5. Run `node scripts/cloud-secrets.mjs`. It copies the settings to Vercel and Cloudflare.
   (The project names `chatdock-api` and `chatdock-web` are written in that script.)
6. Create the tables, then your login (in `apps/api`):

   ```bash
   node --env-file=.env.cloud.local node_modules/drizzle-kit/bin.cjs push
   node --env-file=.env.cloud.local scripts/create-owner.mjs <username> "Your Name" "Team name"
   ```

7. In the web project, set `CONTACT_EMAIL` to a public contact address. It turns on the `/privacy` page, which Meta
   needs before you can publish your app.
8. Deploy both Vercel projects from the repository's root folder.

## Send messages to the online copy

- **Telegram**: each team pastes its bot's token on the **Channels** page. ChatDock tells Telegram where to send the
  messages. A bot has one destination, so use another bot on your own computer.
- **Facebook**: in the Meta app, set the webhook to `https://<api project>.vercel.app/api/webhooks/facebook`
  and add `https://<web project>.vercel.app/api/channels/facebook/callback` to the Facebook Login redirect addresses.

## Limits of the free plans

- Files up to 25 MB; about 1 GB of stored files (Workers KV).
- The database sleeps after 5 quiet minutes, so the first request after that is slower.
- Vercel's free plan is for non-commercial use.
