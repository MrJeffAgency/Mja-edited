# mja-edited minimal plugin API

Minimal plugin catalog API for mja-edited. Deployable on Cloudflare Workers.

## Endpoints

- `GET /store` (simple HTML store page)
- `GET /api/status`
- `GET /api/plugins?page=1&limit=20&name=...`
- `GET /api/plugin?orderBy=downloads|newest&page=1&limit=20`
- `GET /api/plugin/:id`
- `GET /api/plugin/:id/icon` (extracts the icon from the plugin zip)
- `GET /api/plugin/:id/download` (proxies the plugin zip URL and counts the install)
- `GET /api/plugin/check-update/:id/:version`
- `GET /api/faqs?platform=android|ios`

Read-only for app users. No login/purchases/refunds/comments.

## Deploy

```sh
cd api
npx wrangler login
npx wrangler deploy
```

Set the worker URL in `src/lib/config.js`:

```js
API_BASE: "https://<your-worker>.workers.dev/api",
```

## Dynamic plugins (no redeploy needed)

By default the catalog has one built-in plugin. To add/remove plugins dynamically, bind a KV namespace named `PLUGINS_KV`.

```sh
npx wrangler kv namespace create PLUGINS_KV
```

Add the binding to `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "PLUGINS_KV"
id = "<id from command>"
```

Redeploy once after adding the binding.

## Admin API (optional)

Set secret:

```sh
npx wrangler secret put ADMIN_TOKEN
```

Add/update plugin:

```sh
curl -X POST https://<worker>/api/admin/plugins \
  -H "Authorization: Bearer <ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"id":"mrjeffagency.templates","name":"Templates","version":"1.5.5","download":"https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/Templates_plugin.zip","icon":"https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/icon.png","description":"...","author":"MrJeffAgency","keywords":["templates"]}'
```

Delete plugin:

```sh
curl -X DELETE https://<worker>/api/admin/plugins/<plugin.id> \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

## Telegram bot admin (optional)

This lets the admin add plugins by chatting with a Telegram bot.

1. Create a bot with @BotFather and copy the token.
2. Set worker secrets:

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_ADMIN_CHAT_ID
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

`TELEGRAM_ADMIN_CHAT_ID` is your numeric Telegram user/chat id (only this admin can use commands).

3. Set webhook:

```sh
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<worker>/telegram/<TELEGRAM_WEBHOOK_SECRET>"
```

4. Bot commands (admin only):

```text
/list
/builder
/release
/remove <plugin.id or zip-url>
/delete <plugin.id or zip-url>
/add <plugin-zip-url>
/addjson {"id":"...","name":"...","version":"1.0.0","download":"https://.../plugin.zip"}
```

You can also just send a `.zip` URL. Several URLs can be sent in one message.

`/builder` registers `mja-builder` (the Android Studio-style Gradle builder) and its `acode.additional.langmodes` dependency in the correct order.

Notes:
- The bot reads `plugin.json` from inside the zip. A `plugin.json` next to the zip also works.
- The `download` URL must be a public zip (GitHub raw, release asset, or other host). Telegram file URLs expire.
- `/release` replies with the latest GitHub release URL and posts it to the channel (`TELEGRAM_CHANNEL_ID`, default `@Mjaedited`). The bot must be an admin in that channel with the "Post messages" permission.
- `/remove` and `/delete` accept either a plugin id or the plugin zip URL. Query strings and `github.com/.../raw/...` links are normalized, and the bot falls back to reading `plugin.json` from the zip.
- `GET /api/plugin/:id/download` increments the plugin's `downloads` count.
- For zip file uploads to be stored automatically, add R2 storage and an upload flow (not included in this minimal version).
