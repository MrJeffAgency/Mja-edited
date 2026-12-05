import parseMjaEditedAPIURL from "./mjaeditedApi";

export default function installAPIFetch(target) {
	if (
		Object.getOwnPropertyDescriptor(target, "fetch")?.configurable === false
	) {
		target.console.warn(
			"mja-edited left the existing fetch unchanged because it is non-configurable.",
		);
		return;
	}
	const transport = target.fetch.bind(target);
	const appFetch = function (input, options) {
		// Preserve mja-edited's legacy credential behavior for string URLs only.
		if (
			typeof input === "string" &&
			parseMjaEditedAPIURL(input, target.location.href)
		) {
			options = { ...options, credentials: "include" };
		}
		return transport(input, options);
	};
	Object.defineProperty(target, "fetch", {
		configurable: false,
		enumerable: true,
		get: () => appFetch,
		// Warn instead of throwing so legacy wrappers do not break startup.
		set() {
			target.console.warn(
				"mja-edited blocked an attempt to replace window.fetch. Use a local fetch wrapper instead.",
			);
		},
	});
}
