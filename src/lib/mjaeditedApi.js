/**
 * Every mja-edited subdomain is trusted with the account token on HTTPS API calls.
 * Adding a subdomain grants that trust; mirror this rule in AppAuthentication.swift.
 * @param {string | URL} value
 * @param {string} [baseURL]
 * @returns {URL | null}
 */
export default function parseMjaEditedAPIURL(value, baseURL) {
	try {
		const url = new URL(String(value), baseURL);
		const host = url.hostname;
		if (
			url.protocol !== "https:" ||
			(host !== "mja-edited.app" && !host.endsWith(".mja-edited.app")) ||
			host.startsWith(".") ||
			host.includes("..") ||
			url.port ||
			url.username ||
			url.password ||
			!(url.pathname === "/api" || url.pathname.startsWith("/api/"))
		)
			return null;
		return url;
	} catch {
		return null;
	}
}
