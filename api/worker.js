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

const BUILDER_PLUGIN_URLS = [
	"https://raw.githubusercontent.com/MrJeffAgency/Mja-edited/main/api/Plug/plugins/acode.additional.langmodes.zip",
	"https://raw.githubusercontent.com/MrJeffAgency/Mja-edited/main/api/Plug/plugins/mja.builder.zip",
];

const RELEASE_URL =
	"https://github.com/MrJeffAgency/Mja-edited/releases/tag/v1.13.10-debug";
const RELEASE_API_URL =
	"https://api.github.com/repos/MrJeffAgency/Mja-edited/releases?per_page=1";

const DEFAULT_FAQS = [
	{
		q: "What is mja-edited?",
		a: "mja-edited is a mobile code editor for Android and iOS. It supports syntax highlighting, a built-in terminal, a plugin store, and AI coding plugins.",
	},
	{
		q: "Where can I download the app?",
		a: "Download the latest APK from the [GitHub releases](https://github.com/MrJeffAgency/Mja-edited/releases). Debug builds are published on the release page.",
	},
	{
		q: "How do I install a plugin?",
		a: "Open the plugins page, choose **Remote**, and install any plugin from the store. You can also install a local `.zip` plugin from **Local**.",
	},
	{
		q: "A plugin is installed but its sidebar icon is missing. What should I do?",
		a: "Make sure the plugin is enabled in **Settings → Plugins**, then restart the app. Plugins that use the `acode` API now load correctly because mja-edited exposes `window.acode`.",
	},
	{
		q: "How do I add a new plugin to the store?",
		a: "Send the plugin's GitHub raw `.zip` URL to the Telegram admin bot [@mjaeditedbot](https://t.me/mjaeditedbot). The bot reads `plugin.json` from the zip and adds it to the store.",
	},
	{
		q: "Why does the download count stay at zero?",
		a: "The count increases when the app downloads a plugin through the mja-edited API. Refresh the store after installing a plugin to see the updated count.",
	},
	{
		q: "Where can I get help or updates?",
		a: "Join the Telegram channel [@Mjaedited](https://t.me/Mjaedited) or open an issue on [GitHub](https://github.com/MrJeffAgency/Mja-edited/issues).",
	},
	{
		q: "Is mja-edited free?",
		a: "The editor and the plugin store are free. Some optional pro features and paid plugins may require a purchase.",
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
		"icon_path",
	];
	for (const field of fields) {
		if (input[field] !== undefined) plugin[field] = input[field];
	}
	plugin.id = String(plugin.id || "").trim();
	plugin.name = String(plugin.name || plugin.id).trim();
	plugin.version = String(plugin.version || "1.0.0").trim();
	plugin.download = String(plugin.download || plugin.source || "").trim();
	plugin.icon = String(plugin.icon || "").trim();
	const author = plugin.author;
	if (author && typeof author === "object") {
		plugin.author = String(author.name || author.email || "Unknown").trim();
		if (!plugin.author_github && author.github) {
			plugin.author_github = String(author.github).trim();
		}
	} else {
		plugin.author = String(author || "Unknown").trim();
	}
	if (plugin.min_version_code === undefined && input.minVersionCode !== undefined) {
		plugin.min_version_code = Number(input.minVersionCode);
	}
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
	if (!token) return { ok: false, description: "TELEGRAM_BOT_TOKEN is not configured" };
	try {
		const response = await fetch(
			`https://api.telegram.org/bot${token}/sendMessage`,
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ chat_id: chatId, text }),
			},
		);
		return await response.json();
	} catch (error) {
		return { ok: false, description: error.message };
	}
}

function normalizePluginReference(value) {
	return normalizeGithubUrl(String(value || "").trim())
		.replace(/[?#].*$/, "")
		.replace(/\/+$/, "");
}

function findPlugin(catalog, value) {
	const raw = String(value || "").trim();
	const needle = normalizePluginReference(raw);
	if (!needle) return undefined;
	return catalog.find((plugin) => {
		const id = String(plugin.id || "").trim();
		const download = normalizePluginReference(plugin.download);
		return id === raw || id === needle || download === needle;
	});
}

async function resolvePluginReference(catalog, value) {
	const direct = findPlugin(catalog, value);
	if (direct || !/^https?:\/\//i.test(value)) return direct;
	const payload = await readZipJson(value, "plugin.json").catch(() => null);
	if (!payload?.id) return undefined;
	return findPlugin(catalog, payload.id);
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

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;

async function inflateZipEntry(bytes) {
	const stream = new Blob([bytes])
		.stream()
		.pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZipEntry(buffer, matches) {
	const view = new DataView(buffer);
	let eocd = -1;
	const stop = Math.max(0, view.byteLength - 65557);
	for (let offset = view.byteLength - 22; offset >= stop; offset--) {
		if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
			eocd = offset;
			break;
		}
	}
	if (eocd < 0) return null;
	const total = view.getUint16(eocd + 10, true);
	let offset = view.getUint32(eocd + 16, true);
	for (let index = 0; index < total; index++) {
		if (offset + 46 > view.byteLength) return null;
		if (view.getUint32(offset, true) !== ZIP_CENTRAL_SIGNATURE) return null;
		const method = view.getUint16(offset + 10, true);
		const compressedSize = view.getUint32(offset + 20, true);
		const nameLength = view.getUint16(offset + 28, true);
		const extraLength = view.getUint16(offset + 30, true);
		const commentLength = view.getUint16(offset + 32, true);
		const localOffset = view.getUint32(offset + 42, true);
		const name = new TextDecoder().decode(
			new Uint8Array(buffer, offset + 46, nameLength),
		);
		if (matches(name)) {
			const localNameLength = view.getUint16(localOffset + 26, true);
			const localExtraLength = view.getUint16(localOffset + 28, true);
			const start = localOffset + 30 + localNameLength + localExtraLength;
			const data = buffer.slice(start, start + compressedSize);
			const bytes =
				method === 0 ? new Uint8Array(data) : await inflateZipEntry(data);
			return { name, bytes };
		}
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return null;
}

async function readZipTextEntries(downloadUrl, names) {
	const response = await fetch(downloadUrl, {
		headers: { "user-agent": "mja-edited-api" },
	});
	if (!response.ok) return null;
	const buffer = await response.arrayBuffer();
	const wanted = new Set(names.filter(Boolean));
	const found = {};
	const view = new DataView(buffer);
	let eocd = -1;
	const stop = Math.max(0, view.byteLength - 65557);
	for (let offset = view.byteLength - 22; offset >= stop; offset--) {
		if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
			eocd = offset;
			break;
		}
	}
	if (eocd < 0) return found;
	const total = view.getUint16(eocd + 10, true);
	let offset = view.getUint32(eocd + 16, true);
	for (let index = 0; index < total && wanted.size > 0; index++) {
		if (offset + 46 > view.byteLength) return found;
		if (view.getUint32(offset, true) !== ZIP_CENTRAL_SIGNATURE) return found;
		const method = view.getUint16(offset + 10, true);
		const compressedSize = view.getUint32(offset + 20, true);
		const nameLength = view.getUint16(offset + 28, true);
		const extraLength = view.getUint16(offset + 30, true);
		const commentLength = view.getUint16(offset + 32, true);
		const localOffset = view.getUint32(offset + 42, true);
		const name = new TextDecoder().decode(
			new Uint8Array(buffer, offset + 46, nameLength),
		);
		const matched = [...wanted].find((n) => name === n || name.endsWith(`/${n}`));
		if (matched) {
			const localNameLength = view.getUint16(localOffset + 26, true);
			const localExtraLength = view.getUint16(localOffset + 28, true);
			const start = localOffset + 30 + localNameLength + localExtraLength;
			const data = buffer.slice(start, start + compressedSize);
			const bytes =
				method === 0 ? new Uint8Array(data) : await inflateZipEntry(data);
			found[matched] = new TextDecoder().decode(bytes);
			wanted.delete(matched);
		}
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return found;
}

async function readZipJson(downloadUrl, filename) {
	const entries = await readZipTextEntries(downloadUrl, [filename]);
	const text = entries && entries[filename];
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

async function fetchText(url) {
	try {
		const response = await fetch(url, { headers: { "user-agent": "mja-edited-api" } });
		if (!response.ok) return "";
		return await response.text();
	} catch {
		return "";
	}
}

async function fetchPluginJsonFromZipUrl(downloadUrl) {
	const base = inferRawGithubBase(downloadUrl);
	if (base) {
		const pluginJsonUrl = `${base}/plugin.json`;
		const response = await fetch(pluginJsonUrl, {
			headers: { "user-agent": "mja-edited-api" },
		});
		if (response.ok) {
			const payload = await response.json().catch(() => null);
			if (payload && typeof payload === "object" && payload.id) {
				const readmeName = payload.readme && !/^https?:/i.test(payload.readme) ? String(payload.readme).replace(/^\/+/, "") : "";
				const changelogName = payload.changelogs && !/^https?:/i.test(payload.changelogs) ? String(payload.changelogs).replace(/^\/+/, "") : "";
				const [readme, changelogs] = await Promise.all([
					readmeName ? fetchText(`${base}/${readmeName}`) : Promise.resolve(""),
					changelogName ? fetchText(`${base}/${changelogName}`) : Promise.resolve(""),
				]);
				return { payload, base, source: "folder", readme, changelogs };
			}
		}
	}
	const entries = await readZipTextEntries(downloadUrl, ["plugin.json"]);
	const pluginText = entries && entries["plugin.json"];
	if (!pluginText) return null;
	let payload = null;
	try { payload = JSON.parse(pluginText); } catch { return null; }
	if (!payload || typeof payload !== "object" || !payload.id) return null;
	const names = [];
	if (payload.readme && !/^https?:/i.test(payload.readme)) names.push(String(payload.readme).replace(/^\/+/, ""));
	if (payload.changelogs && !/^https?:/i.test(payload.changelogs)) names.push(String(payload.changelogs).replace(/^\/+/, ""));
	let docs = {};
	if (names.length) docs = (await readZipTextEntries(downloadUrl, names)) || {};
	const readmeName = payload.readme && !/^https?:/i.test(payload.readme) ? String(payload.readme).replace(/^\/+/, "") : "";
	const changelogName = payload.changelogs && !/^https?:/i.test(payload.changelogs) ? String(payload.changelogs).replace(/^\/+/, "") : "";
	return { payload, base, source: "zip", readme: (readmeName && docs[readmeName]) || "", changelogs: (changelogName && docs[changelogName]) || "" };
}

function completePluginFromPayload(payload, downloadUrl, found, origin) {
	const plugin = { ...payload };
	plugin.download = downloadUrl;
	const relative = (value) => value && !/^https?:/i.test(value);
	if (relative(plugin.icon)) {
		plugin.icon_path = String(plugin.icon).replace(/^\/+/, "");
		plugin.icon =
			found.source === "zip" && origin
				? `${origin}/api/plugin/${encodeURIComponent(plugin.id)}/icon`
				: `${found.base}/${plugin.icon_path}`;
	}
	if (relative(plugin.readme) && found.source === "folder" && found.base) {
		plugin.readmeUrl = `${found.base}/${String(plugin.readme).replace(/^\/+/, "")}`;
	}
	if (relative(plugin.changelogs) && found.source === "folder" && found.base) {
		plugin.changelogsUrl = `${found.base}/${String(plugin.changelogs).replace(/^\/+/, "")}`;
	}
	if (found.readme) {
		plugin.description = String(found.readme);
	}
	if (found.changelogs) {
		plugin.changelogs = String(found.changelogs);
	}
	return plugin;
}

async function registerPluginFromUrl(env, downloadUrl, origin) {
	const found = await fetchPluginJsonFromZipUrl(downloadUrl);
	if (!found) {
		throw new Error(
			"Could not read plugin.json from that zip. Use a GitHub raw zip URL, or send /add with key=value fields.",
		);
	}
	const payload = completePluginFromPayload(
		found.payload,
		downloadUrl,
		found,
		origin,
	);
	const catalog = await readCatalog(env);
	const existing = catalog.find((plugin) => plugin.id === payload.id);
	const plugin = sanitizePlugin(payload, existing);
	await writeCatalog(env, [
		plugin,
		...catalog.filter((item) => item.id !== plugin.id),
	]);
	return plugin;
}

async function registerPluginUrls(env, urls, origin) {
	const saved = [];
	const failed = [];
	for (const downloadUrl of urls) {
		try {
			const plugin = await registerPluginFromUrl(env, downloadUrl, origin);
			saved.push(`${plugin.id} — ${plugin.name} v${plugin.version}`);
		} catch (error) {
			failed.push(`${downloadUrl}: ${error.message}`);
		}
	}
	return { saved, failed };
}

function registrationReply({ saved, failed }, includeHint = true) {
	const lines = [];
	if (saved.length) {
		lines.push(`Saved ${saved.length} plugin(s):`, ...saved);
		if (includeHint) {
			lines.push("", "Remove with /remove <zip-url> or /delete <zip-url>.");
		}
	}
	if (failed.length) {
		if (lines.length) lines.push("");
		lines.push(`Failed ${failed.length}:`, ...failed);
	}
	return lines.join("\n") || "Nothing to save.";
}

async function readPluginIcon(downloadUrl, iconPath) {
	const response = await fetch(downloadUrl, {
		headers: { "user-agent": "mja-edited-api" },
	});
	if (!response.ok) return null;
	const buffer = await response.arrayBuffer();
	const target = String(iconPath || "icon.png").replace(/^\/+/, "");
	let entry = await readZipEntry(
		buffer,
		(name) => name === target || name.endsWith(`/${target}`),
	);
	if (!entry) {
		entry = await readZipEntry(buffer, (name) =>
			/(^|\/)icon\.(png|jpe?g|webp|svg|gif)$/i.test(name),
		);
	}
	if (!entry) return null;
	return { bytes: entry.bytes, type: imageType(entry.name) };
}

function imageType(name) {
	const value = String(name).toLowerCase();
	if (value.endsWith(".svg")) return "image/svg+xml";
	if (value.endsWith(".webp")) return "image/webp";
	if (value.endsWith(".jpg") || value.endsWith(".jpeg")) return "image/jpeg";
	if (value.endsWith(".gif")) return "image/gif";
	return "image/png";
}

async function recordDownload(env, id) {
	if (!env.PLUGINS_KV) return;
	try {
		const catalog = await readCatalog(env);
		let found = false;
		const next = catalog.map((item) => {
			if (item.id !== id) return item;
			found = true;
			return { ...item, downloads: Number(item.downloads || 0) + 1 };
		});
		if (found) await writeCatalog(env, next);
	} catch (error) {
		console.error("download count update failed", error);
	}
}

async function latestReleaseUrl() {
	try {
		const response = await fetch(RELEASE_API_URL, {
			headers: {
				"user-agent": "mja-edited-api",
				accept: "application/vnd.github+json",
			},
		});
		if (response.ok) {
			const releases = await response.json();
			if (Array.isArray(releases) && releases[0]?.html_url) {
				return releases[0].html_url;
			}
		}
	} catch (error) {
		console.error("release lookup failed", error);
	}
	return RELEASE_URL;
}

async function handleTelegram(request, env, secret) {
	if (!env.TELEGRAM_WEBHOOK_SECRET || secret !== env.TELEGRAM_WEBHOOK_SECRET) {
		return json({ error: "Unauthorized" }, 401);
	}
	const update = await request.json();
	const message = update.message || update.edited_message;
	if (!message) return json({ ok: true });

	const origin = new URL(request.url).origin;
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
				"/builder",
				"/release",
				"/remove <plugin.id or zip-url>",
				"/delete <plugin.id or zip-url>",
				"/add <plugin-zip-url>",
				"/addjson <json>",
				"",
				"You can also just send a .zip URL.",
				"I read plugin.json from inside the zip, so no extra files are needed.",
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

	if (text === "/builder") {
		const result = await registerPluginUrls(env, BUILDER_PLUGIN_URLS, origin);
		const reply = result.failed.length
			? `mja-builder could not be installed:\n${registrationReply(result, false)}\n\nThe builder needs Additional Language Modes first.`
			: `mja-builder is ready:\n${registrationReply(result, false)}\n\nOpen a Gradle project from ~/ and tap the robot icon, or press Ctrl+Shift+B.`;
		await telegramSend(env, chatId, reply);
		return json({ ok: true });
	}

	if (text === "/release" || text === "/apk" || text === "/channel") {
		const releaseUrl = await latestReleaseUrl();
		const channelId = String(env.TELEGRAM_CHANNEL_ID || "@Mjaedited").trim();
		const chatUsername = message.chat?.username
			? `@${message.chat.username}`
			: "";
		const inChannel =
			String(chatId) === channelId ||
			(chatUsername && chatUsername.toLowerCase() === channelId.toLowerCase());
		let channelLine = "";
		if (channelId && !inChannel) {
			const result = await telegramSend(
				env,
				channelId,
				`New mja-edited release:\n${releaseUrl}`,
			);
			channelLine = result?.ok
				? `\n\nPosted to channel: ${channelId}`
				: `\n\nChannel post failed: ${result?.description || "unknown error"}\nAdd the bot as an admin with "Post messages" permission in ${channelId}.`;
		}
		await telegramSend(
			env,
			chatId,
			`Latest mja-edited release:\n${releaseUrl}${channelLine}`,
		);
		return json({ ok: true });
	}

	if (text === "/remove" || text === "/delete") {
		await telegramSend(
			env,
			chatId,
			"Use /remove <plugin.id or zip-url>\nSend /list to see plugin ids.",
		);
		return json({ ok: true });
	}

	if (text.startsWith("/remove ") || text.startsWith("/delete ")) {
		const value = text.replace(/^\/(?:remove|delete)\s+/, "").trim();
		const catalog = await readCatalog(env);
		const plugin = await resolvePluginReference(catalog, value);
		if (!plugin) {
			await telegramSend(
				env,
				chatId,
				`Not found: ${value}\nSend /list to see plugin ids.`,
			);
			return json({ ok: true });
		}
		await writeCatalog(
			env,
			catalog.filter((item) => item.id !== plugin.id),
		);
		await telegramSend(env, chatId, `Removed: ${plugin.id} — ${plugin.name}`);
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

	const urlMatches = [...text.matchAll(/https?:\/\/\S+\.zip\b\S*/gi)].map(
		(match) => match[0],
	);
	if (urlMatches.length && !/^\/add\b/i.test(text)) {
		const result = await registerPluginUrls(env, urlMatches, origin);
		await telegramSend(env, chatId, registrationReply(result));
		return json({ ok: true });
	}

	if (text.startsWith("/add")) {
		const body = text.replace(/^\/add\s*/, "").trim();
		const singleUrl = body.match(/^https?:\/\/\S+\.zip\b\S*$/i);
		if (singleUrl) {
			const result = await registerPluginUrls(env, [singleUrl[0]], origin);
			await telegramSend(env, chatId, registrationReply(result));
			return json({ ok: true });
		}
		const payload = parseKeyValueLines(body);
		if (payload.download && !payload.id) {
			try {
				const plugin = await registerPluginFromUrl(env, payload.download, origin);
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

function escapeHtml(value) {
	return String(value ?? "").replace(/[&<>"']/g, (character) => {
		switch (character) {
			case "&":
				return "&amp;";
			case "<":
				return "&lt;";
			case ">":
				return "&gt;";
			case '"':
				return "&quot;";
			default:
				return "&#39;";
		}
	});
}

function storePage(catalog) {
	const cards = catalog
		.map((plugin) => {
			const id = encodeURIComponent(plugin.id);
			const icon = plugin.icon
				? `<img src="${escapeHtml(plugin.icon)}" alt="" loading="lazy">`
				: `<span class="fallback">${escapeHtml((plugin.name || "?").slice(0, 1))}</span>`;
			return `<article class="card">${icon}<div class="body"><h2>${escapeHtml(plugin.name || plugin.id)}</h2><p class="meta">v${escapeHtml(plugin.version)} · ${escapeHtml(plugin.author || "Unknown")} · ${Number(plugin.downloads || 0)} downloads</p><p class="description">${escapeHtml(plugin.description || "No description.")}</p><p class="links"><a class="btn" href="/api/plugin/download/${id}">Download</a><a href="/api/plugin/${id}">Details</a></p></div></article>`;
		})
		.join("");
	return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mja-edited plugin store</title><style>body{font-family:system-ui,sans-serif;margin:0;background:#0f1115;color:#e6e8ee}a{color:#7ab7ff}header{padding:24px 20px;border-bottom:1px solid #252a35}header h1{margin:0 0 6px;font-size:22px}header p{margin:0}main{display:grid;gap:14px;padding:20px;max-width:900px;margin:0 auto}.card{display:flex;gap:14px;padding:14px;border:1px solid #252a35;border-radius:12px;background:#161a22}.card img,.card .fallback{width:56px;height:56px;border-radius:12px;object-fit:cover;flex:none}.card .fallback{display:grid;place-items:center;background:#252a35;font-size:24px;font-weight:700}.card h2{margin:0;font-size:17px}.meta{margin:4px 0;color:#9aa4b2;font-size:12px}.description{margin:8px 0;color:#c7ccd6;font-size:14px}.links{margin:10px 0 0;display:flex;gap:14px;align-items:center}.btn{display:inline-block;padding:7px 12px;border-radius:8px;background:#2f6fed;color:#fff;text-decoration:none;font-size:14px}@media(max-width:520px){.card{flex-direction:column}}</style></head><body><header><h1>mja-edited plugin store</h1><p><a href="/api/plugins">JSON API</a> · <a href="/api/faqs?platform=android">FAQs</a></p></header><main>${cards || "<p>No plugins yet.</p>"}</main></body></html>`;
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
				`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mja-edited API</title><style>body{font-family:system-ui;margin:40px;line-height:1.5;max-width:720px}code{background:#f4f4f4;padding:2px 5px;border-radius:4px}</style><h1>mja-edited API</h1><p>Plugin catalog API is running.</p><ul><li><a href="/store">Plugin store</a></li><li><a href="/api/status">/api/status</a></li><li><a href="/api/plugins">/api/plugins</a></li></ul><p>Admin updates use <code>/api/admin/plugins</code> (Bearer token) or a Telegram bot webhook.</p>`,
			);
		}

		if (path === "/store") {
			return html(storePage(await readCatalog(env)));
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
			if (rest.endsWith("/icon")) {
				const id = decodeURIComponent(rest.slice(0, -"/icon".length));
				const plugin = (await readCatalog(env)).find((item) => item.id === id);
				if (!plugin?.download) return notFound();
				const icon = await readPluginIcon(plugin.download, plugin.icon_path);
				if (!icon) return notFound();
				return new Response(icon.bytes, {
					headers: {
						"content-type": icon.type,
						"access-control-allow-origin": "*",
						"cache-control": "public, max-age=86400",
					},
				});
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
				if (response.ok) await recordDownload(env, plugin.id);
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
		if (path === "/api/faqs") {
			const platform = normalize(url.searchParams.get("platform"));
			const faqs = platform
				? DEFAULT_FAQS.filter((faq) => !faq.platform || faq.platform === platform)
				: DEFAULT_FAQS;
			return json(faqs);
		}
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
