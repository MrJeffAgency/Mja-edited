# mja-edited plugin API

Minimal plugin catalog API for mja-edited. Deployable on Cloudflare Workers.

- Live worker: `https://mja-edited-api.hdo-box.workers.dev`
- Store API base used by app (`src/lib/config.js`): `https://mja-edited-api.hdo-box.workers.dev/api`
- Plugin catalog is stored in Cloudflare KV (`PLUGINS_KV`, key: `catalog`)

## Endpoints

- `GET /store` (simple HTML store page)
- `GET /api/status`
- `GET /api/plugins?page=1&limit=20&name=...`
- `GET /api/plugin?orderBy=downloads|newest&page=1&limit=20`
- `GET /api/plugin/:id`
- `GET /api/plugin/:id/icon` (extracts icon from the plugin zip)
- `GET /api/plugin/:id/download` (proxies plugin zip URL and increments download count)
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

## KV catalog

The live catalog is stored in KV namespace binding `PLUGINS_KV` under key `catalog`.

`wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "PLUGINS_KV"
id = "<namespace-id>"
```

Manual update (download/edit/upload full catalog JSON):

```sh
cd api
npx -y wrangler@4.177.0 kv key get catalog --namespace-id <namespace-id> --remote > ./catalog.json
# edit catalog.json (or generate ./catalog-updated.json)
npx -y wrangler@4.177.0 kv key put catalog --namespace-id <namespace-id> --remote --path ./catalog-updated.json
curl -s "https://<worker>/api/plugins?limit=100"
```

Plugin entry fields commonly used: `id`, `name`, `version`, `icon`, `author`, `author_github`, `keywords`, `license`, `download`, `price`, `readme`, `changelogs`, `files`, `icon_path`, `supported_editor`, `min_version_code`, `downloads`, `votes_up`, `votes_down`, `comment_count`.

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
  -d '{"id":"mrjeffagency.templates","name":"Templates","version":"1.5.5","download":"https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/Templates_plugin.zip","icon":"https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/icon.png","author":"MrJeffAgency","keywords":["templates"]}'
```

Delete plugin:

```sh
curl -X DELETE https://<worker>/api/admin/plugins/<plugin.id> \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

## Telegram bot admin (optional)

Lets admin manage plugins by chatting with a Telegram bot.

1. Create a bot with @BotFather and copy the token.
2. Set worker secrets:

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_ADMIN_CHAT_ID
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
# optional (default is @Mjaedited)
npx wrangler secret put TELEGRAM_CHANNEL_ID
```

`TELEGRAM_ADMIN_CHAT_ID` is your numeric Telegram user/chat id (only this admin can use commands).

3. Set webhook:

```sh
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<worker>/telegram/<TELEGRAM_WEBHOOK_SECRET>"
```

4. Bot commands (admin only):

```text
/start
/help
/list
/builder
/release
/remove <plugin.id or zip-url>
/delete <plugin.id or zip-url>
/add <plugin-zip-url>
/addjson {"id":"...","name":"...","version":"1.0.0","download":"https://.../plugin.zip"}
```

You can also just send a `.zip` URL. Several URLs can be sent in one message.

Notes:
- Bot reads `plugin.json` from inside the zip. A `plugin.json` next to the zip also works.
- The `download` URL must be a public zip (GitHub raw, release asset, or other host). Telegram file URLs expire.
- `/builder` registers `mja-builder` and its `acode.additional.langmodes` dependency in the correct order.
- `/release` replies with the latest GitHub release URL and posts it to the channel (`TELEGRAM_CHANNEL_ID`, default `@Mjaedited`). The bot must be admin in that channel with "Post messages" permission.
- `/remove` and `/delete` accept a plugin id or plugin zip URL.
- `GET /api/plugin/:id/download` increments the plugin `downloads` count.
- Repo zip files in `api/Plug/plugins/` are not auto-synced to the store; update KV (bot `/add` or wrangler).
