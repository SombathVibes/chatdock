# Connect a Facebook Page

DL Chat shows the Messenger chats of your Facebook Page and lets your team reply
(text, photos, videos, files and voice).

What Facebook does **not** allow:

- **Facebook Groups**: Facebook closed the Groups API in 2024.
- **Personal Messenger**: only Pages can be connected.
- **Late replies**: a Page can only reply within **24 hours** of the customer's
  last message. The inbox shows a warning when time is running out.

You need: a Facebook Page you are an **admin** of, about 20 minutes, and
`apps/api/.env` open in a text editor. `TOKEN_ENCRYPTION_KEY` must be set in `.env`
(any long random text: `openssl rand -base64 32`).

---

## 1. Create a Meta app

1. Go to <https://developers.facebook.com> and log in with the Facebook account that
   is admin of the Page. Accept the developer terms if asked.
2. **My Apps → Create app**.
3. Use case: choose **"Engage with customers on Messenger from Meta"**.
   (If you only see app *types*, choose **Business**.)
4. Give it a name, for example `DL Chat`, and finish.

## 2. Copy the App ID and App Secret

1. In the app: **App settings → Basic**.
2. Copy **App ID** into `.env` as `FACEBOOK_APP_ID=`.
3. Click **Show** next to **App secret** and copy it into `FACEBOOK_APP_SECRET=`.

> Keep the App Secret private, like a password.

## 3. Turn on the Page permissions

In the app: **Use cases → Messenger → Customize → Permissions** (or the "Request permission"
window). Add `pages_show_list`, `pages_manage_metadata`, `pages_read_engagement` and
`business_management`. While the app is in development mode you (an admin) can use them
right away for your own Pages; Meta's review is only needed to go live.

## 4. Give the API a public address (Cloudflare tunnel)

Facebook *sends* new messages to DL Chat, so the API needs an internet address.
On your Mac use Cloudflare's free tunnel (no account needed):

```bash
brew install cloudflared
cloudflared tunnel --url http://127.0.0.1:3001
```

It prints an address like `https://something.trycloudflare.com`. Keep it running.
The address changes each time the tunnel restarts; update it in step 6 when it does.
(ngrok's free addresses did not receive Facebook messages in our tests.)

## 5. Restart the API

Restart `pnpm dev` so it reads `.env`. The log says either the connected Pages or
`No Facebook Pages connected yet`.

## 6. Connect the webhook

1. **Messenger API Settings → Configure webhooks**:
   - **Callback URL**: `https://YOUR-TUNNEL-ADDRESS/api/webhooks/facebook`
   - **Verify token**: the value of `FACEBOOK_VERIFY_TOKEN` in `.env`.
2. Click **Verify and save**, and subscribe the fields `messages`,
   `messaging_postbacks` and `message_echoes`.

## 6b. Connect your Pages (the easy way)

In DL Chat (as owner or admin): click **+** at the top of the chat list →
**Connect Facebook Pages**. Log in to Facebook, tick the Pages you want, allow everything.
You come back to the inbox and the Pages are connected: DL Chat saves each Page's token
(encrypted) and links it to the webhook by itself. Use the same button to add more Pages
later; hover a Page in the menu to disconnect it.

> Alternative without the button: paste Page tokens into `FACEBOOK_PAGE_TOKEN=` (comma-separated)
> and restart the API.

## 7. Test it

While the app is in **development mode**, only people with a role on the app can
message the Page and reach DL Chat: you, and anyone you add under
**App roles → Roles** (they must accept the invite).

Open your Page in Messenger (`https://m.me/YOUR_PAGE_ID`, also in the inbox **+** menu)
and send a message. It appears in DL Chat with a blue **f** badge. Reply from DL Chat.

## 8. Go live (messages from the public)

To receive messages from everyone, Meta must approve the app:

1. **App Review → Permissions and features**: request **Advanced Access** for
   `pages_messaging` (and `pages_manage_metadata`). Meta asks for a short screen
   recording showing how you use it, and a privacy policy URL.
2. **Business verification** of your company may be required.
3. When approved, switch the app from **Development** to **Live** at the top of the dashboard.

For production, use your server's real HTTPS domain in the Callback URL instead of ngrok.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Verify and save" fails | The tunnel must be running, the URL must end with `/api/webhooks/facebook`, and the verify token must match `.env` exactly. Restart the API after editing `.env`. |
| Facebook shows "Invalid Scopes" | Turn on the permissions in step 3, then press Connect again. |
| Messages stopped after a restart | The tunnel address changed: put the new one in step 6. |
| Messages from a friend don't arrive | In development mode they need a role on the app (step 7). |
| "Reply window closed" | The customer last wrote over 24 hours ago. Wait for them to message again. |
| Name shows "Facebook user" | Facebook didn't share the name; usually fixed after App Review (step 8). |
