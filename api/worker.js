const PLUGINS = [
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
		downloads: 0,
		votes_up: 0,
		votes_down: 0,
		comment_count: 0,
		min_version_code: 290,
		supported_editor: "cm,ace",
		price: 0,
	},
];

const PLUGIN_DETAILS = {
	"mrjeffagency.templates": {
		...PLUGINS[0],
		readme:
			"# Templates\n\nA project template generator for mja-edited.\n\n## Remote install\n\n```text\nhttps://raw.githubusercontent.com/MrJeffAgency/Templates_plugin/main/Templates_plugin.zip\n```",
		files: [],
		changelogs:
			"# Changelog\n\n## 1.5.5\n- Templates plugin release for mja-edited.",
		contributors: [{ name: "MrJeffAgency", role: "Developer", github: "MrJeffAgency" }],
	},
};

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"access-control-allow-origin": "*",
			"cache-control": "public, max-age=300",
		},
	});
}

function text(data, status = 200) {
	return new Response(data, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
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

function filterPlugins(url) {
	const name = normalize(url.searchParams.get("name"));
	const orderBy = normalize(url.searchParams.get("orderBy"));
	const page = Math.max(1, Number(url.searchParams.get("page") || 1));
	const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 20)));
	const explore = normalize(url.searchParams.get("explore"));

	let items = [...PLUGINS];
	if (name) {
		items = items.filter((plugin) => {
			const haystack = [plugin.name, plugin.id, plugin.description, ...(plugin.keywords || [])]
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

export default {
	async fetch(request) {
		if (request.method === "OPTIONS") {
			return new Response(null, {
				headers: {
					"access-control-allow-origin": "*",
					"access-control-allow-methods": "GET,POST,OPTIONS",
					"access-control-allow-headers": "content-type,authorization,x-auth-token",
				},
			});
		}

		const url = new URL(request.url);
		const path = url.pathname.replace(/\/+$/, "") || "/";

		if (path === "/" ) {
			return new Response(
				`<!doctype html><meta charset="utf-8"><title>mja-edited API</title><style>body{font-family:system-ui;margin:40px;line-height:1.5}code{background:#f4f4f4;padding:2px 4px;border-radius:4px}</style><h1>mja-edited API</h1><p>Read-only plugin catalog API is running.</p><ul><li><a href="/api/status">/api/status</a></li><li><a href="/api/plugins">/api/plugins</a></li></ul>`,
				{headers:{"content-type":"text/html; charset=utf-8","access-control-allow-origin":"*"}},
			);
		}
		if (path === "/api" || path === "/api/status") {
			return json({ status: "ok", service: "mja-edited-api", mode: "read-only" });
		}

		if (path === "/api/plugins") {
			return json(filterPlugins(url));
		}

		if (path === "/api/plugin") {
			const orderBy = url.searchParams.get("orderBy");
			if (orderBy) return json(filterPlugins(url));
			return notFound();
		}

		if (path.startsWith("/api/plugin/")) {
			const rest = path.slice("/api/plugin/".length);
			if (rest.startsWith("check-update/")) {
				return json({ update: false });
			}
			const id = decodeURIComponent(rest);
			const plugin = PLUGIN_DETAILS[id];
			if (!plugin) return notFound();
			return json(plugin);
		}

		if (path === "/api/promotions") {
			return json([]);
		}

		if (path === "/api/faqs") {
			return json([]);
		}

		if (path === "/api/user") {
			return json({ error: "Authentication not configured" }, 401);
		}

		if (path === "/api/login") {
			return json({ error: "Authentication not configured on this read-only API" }, 501);
		}

		return notFound();
	},
};
