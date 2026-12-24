# Connect a personal Telegram account

Customers write to your own Telegram account, the chats appear in ChatDock, and your
team's replies are sent as you. It uses the same bot as the groups, through Telegram's
official **Secretary Mode** (older name: Business Mode). Telegram Premium is not needed.

## Limits set by Telegram

- **Private chats only.** For groups, add the bot to the group as before.
- **Replies within 24 hours** of the customer's last message. The inbox shows a warning.
- **You cannot write first** to someone from ChatDock. Use Telegram itself for that.
- Only messages sent **after** you connect appear; old history is not copied.

## Set it up

1. In Telegram, open **@BotFather**, choose your bot, and turn on **Secretary Mode**
   (older name: Business Mode). This is needed once per bot.
2. In your Telegram app: **Settings → Chat Automation**
   (older apps: **Settings → Telegram Business → Chatbots**). Enter your bot's @username.
3. Choose **which chats** the bot can see, and allow it to **reply to messages**.
4. In ChatDock, open **Channels** as an owner or admin and click **Approve**.

ChatDock must be running when you connect, or be started within 24 hours.

## Privacy

- **Everyone on the team can read the chats you share.** Leave out family and friends in step 3.
- Any Telegram user can connect their account to a bot in Secretary Mode, so ChatDock saves
  nothing from an account until an owner or admin approves it.
- Telegram's own notices, such as login codes, are never saved.
- Place names are not looked up for locations in these chats, so nothing goes to a map service.

## Stop

Click **Remove** on the Channels page: new messages are ignored and old chats stay. To cut
the link fully, also remove the bot in **Settings → Chat Automation**.
