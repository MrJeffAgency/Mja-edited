const DEFAULT_PLUGINS = [
	{
		id: "mrjeffagency.templates",
		name: "Templates",
		version: "1.5.5",
		icon: "https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/icon.png",
		author: "MrJeffAgency",
		author_verified: true,
		author_github: "MrJeffAgency",
		description: "Project template generator for mja-edited. Create ready-to-use project structures in seconds.",
		keywords: ["templates", "starter", "scaffold", "boilerplate", "project"],
		license: "MIT",
		repository: "https://github.com/MrJeffAgency/Templates_plugin.git",
		download: "https://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/Templates_plugin.zip",
		downloads: 0,
		votes_up: 0,
		votes_down: 0,
		comment_count: 0,
		min_version_code: 290,
		supported_editor: "cm,ace",
		price: 0,
	},
];

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"access-control-allow-origin": "*",
			"cache-control": "no-store",
		},
	});
}

function html(content, status = 200) {
	return new Response(content, {
		status,
		headers: {
			"content-type": "text/html; charset=utf-8",
			"access-control-allow-origin": "*",
		},
	});
}

function notFound() {
	return json({ error: "Not found" }, 404);
}

function normalize(value) {
	return String(value || "").toLowerCase().trim();
}

function asArray(value) {
	return Array.isArray(value) ? value : [];
}

async function readCatalog(env) {
	if (!env.PLUGINS_KV) return [...DEFAULT_PLUGINS];
	const raw = await env.PLUGINS_KV.get("catalog", "json");
	if (!Array.isArray(raw) || raw.length === 0) return [...DEFAULT_PLUGINS];
	return raw;
}

async function writeCatalog(env, catalog) {
	if (!env.PLUGINS_KV) throw new Error("PLUGINS_KV binding is not configured");
	await env.PLUGINS_KV.put("catalog", JSON.stringify(catalog));
}

function sanitizePlugin(input, existing) {
	const plugin = { ...(existing || {}) };
	const fields = [
		"id",
		"name",
		"version",
		"icon",
		"author",
		"author_github",
		"author_verified",
		"description",
		"keywords",
		"license",
		"repository",
		"download",
		"downloads",
		"votes_up",
		"votes_down",
		"comment_count",
		"min_version_code",
		"supported_editor",
		"price",
		"readme",
		"changelogs",
		"contributors",
		"files",
	];
	for (const field of fields) {
		if (input[field] !== undefined) plugin[field] = input[field];
	}
	plugin.id = String(plugin.id || "").trim();
	plugin.name = String(plugin.name || plugin.id).trim();
	plugin.version = String(plugin.version || "1.0.0").trim();
	plugin.download = String(plugin.download || plugin.source || "").trim();
	plugin.icon = String(plugin.icon || "").trim();
	plugin.author = String(plugin.author || "Unknown").trim();
	plugin.keywords = asArray(plugin.keywords);
	plugin.supported_editor = String(plugin.supported_editor || "cm,ace");
	plugin.price = Number(plugin.price || 0);
	plugin.downloads = Number(plugin.downloads || 0);
	plugin.votes_up = Number(plugin.votes_up || 0);
	plugin.votes_down = Number(plugin.votes_down || 0);
	plugin.comment_count = Number(plugin.comment_count || 0);
	plugin.min_version_code = Number(plugin.min_version_code || 290);
	if (!plugin.id) throw new Error("Plugin id is required");
	if (!plugin.download) throw new Error("Plugin download URL is required");
	return plugin;
}

function filterPlugins(catalog, url) {
	const name = normalize(url.searchParams.get("name"));
	const orderBy = normalize(url.searchParams.get("orderBy"));
	const page = Math.max(1, Number(url.searchParams.get("page") || 1));
	const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 20)));
	const explore = normalize(url.searchParams.get("explore"));

	let items = [...catalog];
	if (name) {
		items = items.filter((plugin) => {
			const haystack = [
				plugin.name,
				plugin.id,
				plugin.description,
				...(plugin.keywords || []),
			]
				.map(normalize)
				.join(" ");
			return haystack.includes(name);
		});
	}

	if (orderBy === "downloads") {
		items.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
	} else if (orderBy === "newest") {
		items.reverse();
	}

	if (explore === "random") {
		items.sort(() => 0.5 - Math.random());
	}

	const start = (page - 1) * limit;
	return items.slice(start, start + limit);
}

function isAdmin(request, env) {
	const token = env.ADMIN_TOKEN;
	if (!token) return false;
	const header = request.headers.get("authorization") || "";
	return header === `Bearer ${token}`;
}

async function handleAdminUpsert(request, env) {
	if (!isAdmin(request, env)) return json({ error: "Unauthorized" }, 401);
	const body = await request.json();
	const catalog = await readCatalog(env);
	const existing = catalog.find((plugin) => plugin.id === body.id);
	const plugin = sanitizePlugin(body, existing);
	const next = catalog.filter((item) => item.id !== plugin.id);
	next.unshift(plugin);
	await writeCatalog(env, next);
	return json({ ok: true, plugin });
}

async function handleAdminDelete(request, env, id) {
	if (!isAdmin(request, env)) return json({ error: "Unauthorized" }, 401);
	const catalog = await readCatalog(env);
	const next = catalog.filter((item) => item.id !== id);
	await writeCatalog(env, next);
	return json({ ok: true, id, removed: catalog.length !== next.length });
}

async function telegramSend(env, chatId, text) {
	const token = env.TELEGRAM_BOT_TOKEN;
	if (!token) return;
	await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ chat_id: chatId, text }),
	});
}

function parseKeyValueLines(text) {
	const result = {};
	for (const line of String(text || "").split(/\r?\n/)) {
		const index = line.indexOf("=");
		if (index === -1) continue;
		const key = line.slice(0, index).trim();
		const value = line.slice(index + 1).trim();
		if (key) result[key] = value;
	}
	return result;
}

function inferRawGithubBase(downloadUrl) {
	const value = String(downloadUrl || "");
	const github = value.match(
		/^(https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/.*)\/[^/?#]+\.zip(?:[?#].*)?$/i,
	);
	if (github) return github[1];
	const generic = value.match(/^(https?:\/\/.*)\/[^/?#]+\.zip(?:[?#].*)?$/i);
	return generic ? generic[1] : "";
}

function normalizeGithubUrl(url) {
	return String(url || "")
		.replace("https://github.com/", "https://raw.githubusercontent.com/")
		.replace("/raw/", "/");
}

async function fetchPluginJsonFromZipUrl(downloadUrl) {
	const base = inferRawGithubBase(downloadUrl);
	if (!base) return null;
	const pluginJsonUrl = `${base}/plugin.json`;
	const response = await fetch(pluginJsonUrl, { headers: { "user-agent": "mja-edited-api" } });
	if (!response.ok) return null;
	const payload = await response.json();
	if (!payload || typeof payload !== "object" || !payload.id) return null;
	return { payload, base, pluginJsonUrl };
}

function completePluginFromPayload(payload, downloadUrl, base) {
	const plugin = { ...payload };
	plugin.download = downloadUrl;
	if (plugin.icon && !/^https?:/i.test(plugin.icon) && base) {
		plugin.icon = `${base}/${String(plugin.icon).replace(/^\/+/, "")}`;
	}
	if (plugin.readme && !/^https?:/i.test(plugin.readme) && base) {
		plugin.readmeUrl = `${base}/${String(plugin.readme).replace(/^\/+/, "")}`;
	}
	if (plugin.changelogs && !/^https?:/i.test(plugin.changelogs) && base) {
		plugin.changelogsUrl = `${base}/${String(plugin.changelogs).replace(/^\/+/, "")}`;
	}
	return plugin;
}

async function registerPluginFromUrl(env, downloadUrl) {
	const found = await fetchPluginJsonFromZipUrl(downloadUrl);
	if (!found) {
		throw new Error(
			"Could not read plugin.json near that zip. Use a GitHub raw zip URL with plugin.json in the same folder, or send /add with key=value fields.",
		);
	}
	const payload = completePluginFromPayload(found.payload, downloadUrl, found.base);
	const catalog = await readCatalog(env);
	const existing = catalog.find((plugin) => plugin.id === payload.id);
	const plugin = sanitizePlugin(payload, existing);
	await writeCatalog(env, [plugin, ...catalog.filter((item) => item.id !== plugin.id)]);
	return plugin;
}

async function handleTelegram(request, env, secret) {
	if (!env.TELEGRAM_WEBHOOK_SECRET || secret !== env.TELEGRAM_WEBHOOK_SECRET) {
		return json({ error: "Unauthorized" }, 401);
	}
	const update = await request.json();
	const message = update.message || update.edited_message;
	if (!message) return json({ ok: true });

	const chatId = message.chat?.id;
	const fromId = String(message.from?.id || "");
	const adminChatId = String(env.TELEGRAM_ADMIN_CHAT_ID || "");
	const text = String(message.text || message.caption || "").trim();

	if (!adminChatId || fromId !== adminChatId) {
		console.log("telegram unauthorized sender", { fromId, chatId, text });
		if (chatId) await telegramSend(env, chatId, `Unauthorized. Your Telegram ID: ${fromId}`);
		return json({ ok: true });
	}

	if (text === "/start" || text === "/help") {
		await telegramSend(
			env,
			chatId,
			[
				"mja-edited plugin admin",
				"",
				"Commands:",
				"/list",
				"/remove <plugin.id>",
				"/add <plugin-zip-url>",
				"/addjson <json>",
				"",
				"You can also just send a .zip URL.",
				"For GitHub raw zip URLs, I will read plugin.json from the same folder automatically.",
			].join("\n"),
		);
		return json({ ok: true });
	}

	if (text === "/list") {
		const catalog = await readCatalog(env);
		const lines = catalog.length
			? catalog.map((plugin) => `${plugin.id} — ${plugin.name} v${plugin.version}`)
			: ["No plugins."];
		await telegramSend(env, chatId, lines.join("\n"));
		return json({ ok: true });
	}

	if (text.startsWith("/remove ")) {
		const id = text.slice("/remove ".length).trim();
		const catalog = await readCatalog(env);
		await writeCatalog(env, catalog.filter((plugin) => plugin.id !== id));
		await telegramSend(env, chatId, `Removed: ${id}`);
		return json({ ok: true });
	}

	if (text.startsWith("/addjson ")) {
		const payload = JSON.parse(text.slice("/addjson ".length));
		const catalog = await readCatalog(env);
		const existing = catalog.find((plugin) => plugin.id === payload.id);
		const plugin = sanitizePlugin(payload, existing);
		await writeCatalog(env, [plugin, ...catalog.filter((item) => item.id !== plugin.id)]);
		await telegramSend(env, chatId, `Saved: ${plugin.id} v${plugin.version}`);
		return json({ ok: true });
	}

	const urlMatch = text.match(/https?:\/\/\S+\.zip\b\S*/i);
	if (urlMatch) {
		try {
			const plugin = await registerPluginFromUrl(env, urlMatch[0]);
			await telegramSend(env, chatId, `Saved: ${plugin.id} — ${plugin.name} v${plugin.version}`);
		} catch (error) {
			await telegramSend(env, chatId, `Could not add plugin: ${error.message}`);
		}
		return json({ ok: true });
	}

	if (text.startsWith("/add")) {
		const body = text.replace(/^\/add\s*/, "").trim();
		const payload = parseKeyValueLines(body);
		if (payload.download && !payload.id) {
			try {
				const plugin = await registerPluginFromUrl(env, payload.download);
				await telegramSend(env, chatId, `Saved: ${plugin.id} — ${plugin.name} v${plugin.version}`);
			} catch (error) {
				await telegramSend(env, chatId, `Could not add plugin: ${error.message}`);
			}
			return json({ ok: true });
		}
		if (!payload.id || !payload.download) {
			await telegramSend(env, chatId, "Send a plugin .zip URL, or /add with key=value fields (id, name, version, download).");
			return json({ ok: true });
		}
		if (payload.keywords) {
			payload.keywords = payload.keywords.split(",").map((item) => item.trim()).filter(Boolean);
		}
		const catalog = await readCatalog(env);
		const existing = catalog.find((plugin) => plugin.id === payload.id);
		const plugin = sanitizePlugin(payload, existing);
		await writeCatalog(env, [plugin, ...catalog.filter((item) => item.id !== plugin.id)]);
		await telegramSend(env, chatId, `Saved: ${plugin.id} v${plugin.version}`);
		return json({ ok: true });
	}

	await telegramSend(env, chatId, "Unknown command. Send /help.");
	return json({ ok: true });
}

export default {
	async fetch(request, env) {
		if (request.method === "OPTIONS") {
			return new Response(null, {
				headers: {
					"access-control-allow-origin": "*",
					"access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
					"access-control-allow-headers": "content-type,authorization,x-auth-token",
				},
			});
		}

		const url = new URL(request.url);
		const path = url.pathname.replace(/\/+$/, "") || "/";

		if (path === "/") {
			return html(
				`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mja-edited API</title><style>body{font-family:system-ui;margin:40px;line-height:1.5;max-width:720px}code{background:#f4f4f4;padding:2px 5px;border-radius:4px}</style><h1>mja-edited API</h1><p>Read-only plugin catalog API is running.</p><ul><li><a href="/api/status">/api/status</a></li><li><a href="/api/plugins">/api/plugins</a></li></ul><p>Admin updates use <code>/api/admin/plugins</code> (Bearer token) or a Telegram bot webhook.</p>`,
			);
		}

		if (path === "/api" || path === "/api/status") {
			return json({ status: "ok", service: "mja-edited-api", mode: "read-only" });
		}

		if (path === "/api/plugins") {
			return json(filterPlugins(await readCatalog(env), url));
		}

		if (path === "/api/plugin") {
			if (url.searchParams.get("orderBy")) {
				return json(filterPlugins(await readCatalog(env), url));
			}
			return notFound();
		}

		if (path.startsWith("/api/plugin/")) {
			const rest = path.slice("/api/plugin/".length);
			if (rest.startsWith("check-update/")) {
				return json({ update: false });
			}
			const isDownload = rest.endsWith("/download") || rest.startsWith("download/");
			if (isDownload) {
				const id = decodeURIComponent(
					rest.endsWith("/download")
						? rest.slice(0, -"/download".length)
						: rest.slice("download/".length),
				).split("?")[0];
				const plugin = (await readCatalog(env)).find((item) => item.id === id);
				if (!plugin?.download) return notFound();
				const response = await fetch(plugin.download, {
					headers: { "user-agent": "mja-edited-api" },
				});
				return new Response(response.body, {
					status: response.status,
					headers: {
						"content-type": response.headers.get("content-type") || "application/zip",
						"access-control-allow-origin": "*",
						"cache-control": "no-store",
					},
				});
			}
			const id = decodeURIComponent(rest);
			const plugin = (await readCatalog(env)).find((item) => item.id === id);
			if (!plugin) return notFound();
			return json(plugin);
		}

		if (path === "/api/promotions") return json([]);
		if (path === "/api/faqs") return json([]);
		if (path === "/api/user") return json({ error: "Authentication not configured" }, 401);
		if (path === "/api/login") return json({ error: "Authentication not configured" }, 501);

		if (path === "/api/admin/plugins" && request.method === "POST") {
			return handleAdminUpsert(request, env);
		}
		if (path.startsWith("/api/admin/plugins/") && request.method === "DELETE") {
			return handleAdminDelete(request, env, decodeURIComponent(path.slice("/api/admin/plugins/".length)));
		}

		if (path.startsWith("/telegram/") && request.method === "POST") {
			return handleTelegram(request, env, path.slice("/telegram/".length));
		}

		return notFound();
	},
};
