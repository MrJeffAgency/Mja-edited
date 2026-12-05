# mja-edited minimal read-only API

Minimal read-only API for the mja-edited plugin store. It is intended for Cloudflare Workers.

## What it supports

- `GET /api/status`
- `GET /api/plugins?page=1&limit=20`
- `GET /api/plugins?name=templates`
- `GET /api/plugin?orderBy=downloads&page=1&limit=20`
- `GET /api/plugin/:id`
- `GET /api/plugin/check-update/:id/:version` (always reports no update)

## What it does NOT support

This is read-only. No login, purchases, refunds, comments, paid plugin ownership, or plugin uploads.

## Deploy (Cloudflare Workers)

```sh
cd api
npx wrangler login
npx wrangler deploy
```

After deploy, set the worker URL as `API_BASE` in `src/lib/config.js`, for example:

```js
API_BASE: "https://mja-edited-api.<your-subdomain>.workers.dev/api",
```

Then rebuild the app.
