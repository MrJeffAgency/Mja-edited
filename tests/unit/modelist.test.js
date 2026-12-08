import { afterEach, describe, expect, it } from "vitest";
import "cm/supportedModes";
import {
	addMode,
	getFormatAsMode,
	getModeForPath,
	getModes,
	removeMode,
} from "cm/modelist";

function getModeSpecificityScore(modeInstance) {
	if (modeInstance.name.toLowerCase() === "text") {
		return 0;
	}

	const extensionsStr = modeInstance.extensions;
	let maxScore = 0;

	if (extensionsStr) {
		const patterns = extensionsStr.split("|");
		for (const pattern of patterns) {
			let currentScore = 0;
			if (pattern.startsWith("^")) {
				currentScore = 1000 + (pattern.length - 1);
			} else {
				currentScore = pattern.length;
			}
			if (currentScore > maxScore) {
				maxScore = currentScore;
			}
		}
	}

	for (const matcher of modeInstance.filenameMatchers) {
		const score = 1000 + matcher.source.length;
		if (score > maxScore) {
			maxScore = score;
		}
	}

	return maxScore;
}

function legacyGetModeForPath(path) {
	const modes = getModes();
	let mode = modes.find((entry) => entry.name === "text");
	const fileName = path.split(/[/\\]/).pop() || "";

	const sortedModes = [...modes].sort((a, b) => {
		const scoreDiff = getModeSpecificityScore(b) - getModeSpecificityScore(a);
		if (scoreDiff !== 0) return scoreDiff;
		return modes.indexOf(b) - modes.indexOf(a);
	});

	for (const iMode of sortedModes) {
		if (iMode.supportsFile?.(fileName)) {
			mode = iMode;
			break;
		}
	}
	return mode;
}

function collectParityPaths() {
	const paths = new Set([
		"",
		"README",
		".gitignore",
		".env",
		"Dockerfile",
		"dockerfile",
		"MAKEFILE",
		"Makefile",
		"CMakeLists.txt",
		"Gemfile",
		"Rakefile",
		"BUILD",
		"BUCK",
		"Jenkinsfile",
		"nginx.conf",
		"sites-enabled/nginx.proxy.conf",
		"yarn.lock",
		"Cargo.lock",
		"poetry.lock",
		"package.json",
		"tsconfig.json",
		"foo.text",
		"notes.txt",
		"file.d.ts",
		"file.ts",
		"app.test.js",
		"app.js",
		"APP.JS",
		"src/components/Button.tsx",
		"C:\\Users\\dev\\main.py",
		"folder/sub/file.unknownext",
		"example.html ",
		".bashrc",
		".prettierrc",
		"bun.lock",
		"file.astro",
		"game.luau",
	]);

	for (const mode of getModes()) {
		if (mode.extensions) {
			for (const raw of mode.extensions.split("|")) {
				const pattern = raw.trim();
				if (!pattern) continue;
				if (pattern.startsWith("^")) {
					paths.add(pattern.slice(1));
					paths.add(`/tmp/${pattern.slice(1)}`);
				} else {
					paths.add(`sample.${pattern}`);
					paths.add(`nested/dir/sample.${pattern}`);
				}
			}
		}
		for (const matcher of mode.filenameMatchers) {
			const source = matcher.source;
			if (
				source.startsWith("^") &&
				source.endsWith("$") &&
				!/[|()[*+?]/.test(source.slice(1, -1).replace(/\\./g, ""))
			) {
				const name = source.slice(1, -1).replace(/\\(.)/g, "$1");
				if (name) paths.add(name);
			}
		}
	}

	return [...paths];
}

const addedModes = [];

afterEach(() => {
	while (addedModes.length) {
		removeMode(addedModes.pop());
	}
});

function registerTestMode(name, extensions, options) {
	addMode(name, extensions, name, null, options);
	addedModes.push(name);
}

describe("getModeForPath", () => {
	it("loads Markdown with extended GFM syntax", async () => {
		const markdownMode = getModeForPath("README.md");
		const loadMarkdown = markdownMode.getExtension();
		expect(loadMarkdown).toEqual(expect.any(Function));

		const support = await loadMarkdown();
		const tree = support.language.parser.parse(
			[
				"~~Strikethrough~~",
				"",
				"- [x] Completed task",
				"",
				"| Column 1 | Column 2 |",
				"|----------|----------|",
				"| A        | B        |",
			].join("\n"),
		);
		const syntax = tree.toString();

		expect(syntax).toContain("Strikethrough");
		expect(syntax).toContain("TaskMarker");
		expect(syntax).toContain("Table");
	});

	it.each(["page.xhtml", "page.xht"])("opens %s as HTML", (path) => {
		expect(getModeForPath(path).name).toBe("html");
	});

	it("matches the previous sort-and-scan result for built-in modes", () => {
		const paths = collectParityPaths();
		expect(paths.length).toBeGreaterThan(100);

		const mismatches = [];
		for (const path of paths) {
			const next = getModeForPath(path);
			const legacy = legacyGetModeForPath(path);
			if (next !== legacy) {
				mismatches.push({
					path,
					next: next?.name,
					legacy: legacy?.name,
				});
			}
		}

		expect(mismatches).toEqual([]);
	});

	it("prefers later registrations when specificity is equal", () => {
		registerTestMode("mjaeditedbench-first", "mjaeditedbench");
		registerTestMode("mjaeditedbench-second", "mjaeditedbench");

		expect(getModeForPath("demo.mjaeditedbench").name).toBe(
			"mjaeditedbench-second",
		);

		removeMode("mjaeditedbench-second");
		addedModes.pop();

		expect(getModeForPath("demo.mjaeditedbench").name).toBe(
			"mjaeditedbench-first",
		);
	});

	it("keeps anchored filenames ahead of generic extensions", () => {
		expect(getModeForPath("Dockerfile").name).toBe("dockerfile");
		expect(getModeForPath("dockerfile").name).toBe(
			legacyGetModeForPath("dockerfile").name,
		);
		expect(getModeForPath("CMakeLists.txt").name).toBe("cmake");
		expect(getModeForPath("notes.txt").name).toBe("text");
	});

	it("keeps longer extensions ahead of shorter suffixes", () => {
		expect(getModeForPath("types.d.ts").name).toBe(
			legacyGetModeForPath("types.d.ts").name,
		);
		expect(getModeForPath("types.ts").name).toBe(
			legacyGetModeForPath("types.ts").name,
		);
	});

	it("resolves regex filename matchers", () => {
		expect(getModeForPath("nginx.conf").name).toBe(
			legacyGetModeForPath("nginx.conf").name,
		);
		expect(getModeForPath("BUILD").name).toBe(
			legacyGetModeForPath("BUILD").name,
		);
	});

	it("keeps higher-specificity filename regexes ahead of exact names", () => {
		registerTestMode("mjaedited-exact-foo", "^mjaeditedpluginfile");
		registerTestMode("mjaedited-regex-foo", "", {
			filenameMatchers: [/^mjaeditedpluginfile.*/],
		});

		expect(getModeForPath("mjaeditedpluginfile").name).toBe(
			legacyGetModeForPath("mjaeditedpluginfile").name,
		);
		expect(getModeForPath("mjaeditedpluginfile").name).toBe(
			"mjaedited-regex-foo",
		);
	});

	it("stores the normalized formatAs mode", () => {
		registerTestMode("mjaedited-json-like", "mjaeditedjsonlike", {
			formatAs: " JSON ",
		});
		registerTestMode("mjaedited-plain", "mjaeditedplain");

		expect(getModeForPath("a.mjaeditedjsonlike").formatAs).toBe("json");
		expect(getModeForPath("a.mjaeditedplain").formatAs).toBeNull();
	});

	it("resolves formatAs aliases to the base mode name", () => {
		registerTestMode("mjaedited-json5-like", "mjaeditedjson5like", {
			formatAs: "json5",
		});
		registerTestMode("mjaedited-unknown-base", "mjaeditedunknownbase", {
			formatAs: "mjaedited-missing",
		});

		expect(getFormatAsMode("mjaedited-json5-like")).toBe("json");
		expect(getFormatAsMode("mjaedited-unknown-base")).toBe("mjaedited-missing");
		expect(getFormatAsMode("json")).toBeNull();
	});

	it("ignores malformed mode options from plugins", () => {
		expect(() =>
			registerTestMode("mjaedited-null-options", "mjaeditednullopts", null),
		).not.toThrow();
		registerTestMode("mjaedited-bad-options", "mjaeditedbadopts", {
			aliases: "abc",
			formatAs: 42,
		});

		const mode = getModeForPath("a.mjaeditedbadopts");
		expect(mode.aliases).toEqual([]);
		expect(mode.formatAs).toBeNull();
	});

	it("invalidates plugin registrations immediately", () => {
		registerTestMode("mjaeditedpluginmode", "mjaeditedpluginmode");

		expect(getModeForPath("demo.mjaeditedpluginmode").name).toBe(
			"mjaeditedpluginmode",
		);
		expect(getModes().some((mode) => mode.name === "mjaeditedpluginmode")).toBe(
			true,
		);

		removeMode("mjaeditedpluginmode");
		addedModes.pop();

		expect(getModeForPath("demo.mjaeditedpluginmode").name).toBe("text");
	});

	it("keeps mode-level ranking when a longer suffix is claimed by a lower-ranked mode", () => {
		registerTestMode("mjaedited-long-ts", "ts|verylongextension");
		registerTestMode("mjaedited-dts", "d.ts");

		expect(getModeForPath("types.d.ts").name).toBe(
			legacyGetModeForPath("types.d.ts").name,
		);
		expect(getModeForPath("types.d.ts").name).toBe("mjaedited-long-ts");
		expect(getModeForPath("file.verylongextension").name).toBe(
			"mjaedited-long-ts",
		);
		expect(getModeForPath("file.ts").name).toBe("mjaedited-long-ts");
	});

	it("matches the previous sort-and-scan result for a large mixed folder", () => {
		const files = [];
		for (let i = 0; i < 50; i++) {
			files.push(`src/app${i}.js`);
			files.push(`src/app${i}.ts`);
			files.push(`src/app${i}.json`);
			files.push(`src/app${i}.py`);
			files.push(`src/app${i}.md`);
			files.push(`src/app${i}.css`);
			files.push(`src/app${i}.unknownext`);
			files.push("Dockerfile");
			files.push("nginx.conf");
			files.push("CMakeLists.txt");
			files.push("types.d.ts");
		}

		const mismatches = [];
		for (const file of files) {
			const next = getModeForPath(file);
			const legacy = legacyGetModeForPath(file);
			if (next !== legacy) {
				mismatches.push({
					file,
					next: next?.name,
					legacy: legacy?.name,
				});
			}
		}

		expect(mismatches).toEqual([]);
	});
});
