/**
 * Available app icons that can be selected from the settings.
 * The `id` matches the icon names accepted by `system.setAppIcon`.
 * The `image` is a relative path (relative to the web bundle root) to an SVG
 * preview that is rendered inside the UI.
 */

// Update system.java map too if this is updated
export const APP_ICONS = [
	{ id: "default", label: "Default", image: "icons/ic_mjaedited_default.svg" },
	{
		id: "pro",
		label: "mja-edited Pro",
		image: "icons/ic_mjaedited_pro.svg",
		requiresPro: true,
	},
	{
		id: "midnight_circuit",
		label: "Midnight Circuit",
		image: "icons/ic_mjaedited_midnight_circuit.svg",
	},
	{
		id: "aurora_pulse",
		label: "Aurora Pulse",
		image: "icons/ic_mjaedited_aurora_pulse.svg",
	},
	{
		id: "terminal_glow",
		label: "Terminal Glow",
		image: "icons/ic_mjaedited_terminal_glow.svg",
	},
	{
		id: "solar_flare",
		label: "Solar Flare",
		image: "icons/ic_mjaedited_solar_flare.svg",
	},
	{
		id: "blueprint",
		label: "Blueprint",
		image: "icons/ic_mjaedited_blueprint.svg",
	},
	{
		id: "pixel_party",
		label: "Pixel Party",
		image: "icons/ic_mjaedited_pixel_party.svg",
	},
	{ id: "prism", label: "Prism", image: "icons/ic_mjaedited_prism.svg" },
	{
		id: "porcelain",
		label: "Porcelain",
		image: "icons/ic_mjaedited_porcelain.svg",
	},
	{
		id: "tangerine",
		label: "Tangerine",
		image: "icons/ic_mjaedited_tangerine.svg",
	},
	{ id: "tidal", label: "Tidal", image: "icons/ic_mjaedited_tidal.svg" },
	{ id: "lilac", label: "Lilac", image: "icons/ic_mjaedited_lilac.svg" },
	{ id: "volt", label: "Volt", image: "icons/ic_mjaedited_volt.svg" },
	{ id: "cobalt", label: "Cobalt", image: "icons/ic_mjaedited_cobalt.svg" },
	{ id: "glacier", label: "Glacier", image: "icons/ic_mjaedited_glacier.svg" },
];

export const APP_ICON_IDS = APP_ICONS.map((icon) => icon.id);
