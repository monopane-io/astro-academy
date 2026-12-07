/**
 * The academy's brand: the four values its whole look is worked out from
 * (see the top of src/styles/global.css), light or dark, a logo and a name.
 *
 * They come from two places. Plain settings (BRAND_COLOR, BRAND_COLOR_SCHEME,
 * BRAND_FONT, BRAND_RADIUS, BRAND_TINT, BRAND_LOGO_URL and SITE_NAME) work anywhere the
 * site runs. The project's branding in Monopane, set in its console, is read
 * on each request and wins where it sets a value, so changing it restyles
 * the site without a redeploy. Anything not set keeps the stylesheet's own
 * value, so with neither the site looks exactly as global.css says.
 *
 * Every value is checked here before it reaches the page, whatever its
 * source: a colour must be #rrggbb, a font one of FONTS, a logo an https://
 * address. Anything else is dropped, so no value can carry CSS or markup.
 * This file has no imports on purpose, so it can be tested anywhere.
 */

/**
 * The typefaces the site carries, by the name a setting uses, with the
 * family each one is. Each is an open font loaded at the top of global.css;
 * a browser downloads only the one in use. To add one, install its
 * @fontsource-variable package, import it there and name it here.
 */
export const FONTS = {
	"schibsted-grotesk": '"Schibsted Grotesk Variable"',
	inter: '"Inter Variable"',
	"dm-sans": '"DM Sans Variable"',
	manrope: '"Manrope Variable"',
	"ibm-plex-sans": '"IBM Plex Sans Variable"',
	"plus-jakarta-sans": '"Plus Jakarta Sans Variable"',
	outfit: '"Outfit Variable"',
	"source-serif-4": '"Source Serif 4 Variable", ui-serif, Georgia',
	lora: '"Lora Variable", ui-serif, Georgia',
	/** The reader's own system font: nothing to download. */
	system: "system-ui",
} as const;

export type Font = keyof typeof FONTS;

/**
 * Light or dark for everyone, whatever each reader's own setting. Null (or
 * "auto" in a setting) follows the reader, as the stylesheet does by itself.
 */
export type ColorScheme = "light" | "dark";

/** A brand as the page uses it. A null value keeps the stylesheet's own. */
export interface Brand {
	/** #rrggbb */
	color: string | null;
	colorScheme: ColorScheme | null;
	font: Font | null;
	/** Corners, in rem. */
	radius: number | null;
	tint: number | null;
	logoUrl: string | null;
	name: string | null;
}

export const NO_BRAND: Brand = {
	color: null,
	colorScheme: null,
	font: null,
	radius: null,
	tint: null,
	logoUrl: null,
	name: null,
};

const RADIUS = { min: 0, max: 1.5 };
const TINT = { min: 0, max: 0.05 };

function colour(value: unknown): string | null {
	return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim())
		? value.trim().toLowerCase()
		: null;
}

function scheme(value: unknown): ColorScheme | null {
	return value === "light" || value === "dark" ? value : null;
}

function font(value: unknown): Font | null {
	return typeof value === "string" && Object.hasOwn(FONTS, value.trim())
		? (value.trim() as Font)
		: null;
}

function number(value: unknown, range: { min: number; max: number }): number | null {
	const n =
		typeof value === "number"
			? value
			: typeof value === "string" && /^\d*\.?\d+$/.test(value.trim())
				? Number(value.trim())
				: Number.NaN;
	return Number.isFinite(n) && n >= range.min && n <= range.max ? n : null;
}

function httpsUrl(value: unknown): string | null {
	if (typeof value !== "string" || value.length > 2048) return null;
	try {
		const url = new URL(value.trim());
		return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
	} catch {
		return null;
	}
}

function name(value: unknown): string | null {
	if (typeof value !== "string") return null;
	// Text only: no control characters; markup is escaped where it is shown.
	const text = value.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
	return text ? text.slice(0, 60) : null;
}

/** A brand from anything: a checked value for each field, null for the rest. */
export function toBrand(raw: Record<string, unknown> | null | undefined): Brand {
	if (!raw || typeof raw !== "object") return { ...NO_BRAND };
	return {
		color: colour(raw.color),
		colorScheme: scheme(typeof raw.colorScheme === "string" ? raw.colorScheme.trim() : null),
		font: font(raw.font),
		radius: number(raw.radius, RADIUS),
		tint: number(raw.tint, TINT),
		logoUrl: httpsUrl(raw.logoUrl),
		name: name(raw.name),
	};
}

/** The brand the site's plain settings give (BRAND_COLOR and the rest). */
export function brandFromSettings(env: Record<string, unknown>): Brand {
	return toBrand({
		color: env.BRAND_COLOR,
		colorScheme: env.BRAND_COLOR_SCHEME,
		font: env.BRAND_FONT,
		radius: env.BRAND_RADIUS,
		tint: env.BRAND_TINT,
		logoUrl: env.BRAND_LOGO_URL,
	});
}

/** `over` where it sets a value, else `under`. */
export function mergeBrand(under: Brand, over: Brand): Brand {
	return {
		color: over.color ?? under.color,
		colorScheme: over.colorScheme ?? under.colorScheme,
		font: over.font ?? under.font,
		radius: over.radius ?? under.radius,
		tint: over.tint ?? under.tint,
		logoUrl: over.logoUrl ?? under.logoUrl,
		name: over.name ?? under.name,
	};
}

/**
 * The brand as a `style` for <html>: the values it sets, as the custom
 * properties global.css reads. Empty when it sets none. Built only from
 * checked values, never from text as given.
 */
export function brandStyle(raw: Brand): string {
	const brand = toBrand(raw as unknown as Record<string, unknown>);
	const parts: string[] = [];
	if (brand.color) parts.push(`--brand: ${brand.color}`);
	if (brand.font) parts.push(`--brand-font: ${FONTS[brand.font]}`);
	if (brand.radius !== null) parts.push(`--brand-radius: ${brand.radius}rem`);
	if (brand.tint !== null) parts.push(`--brand-tint: ${brand.tint}`);
	return parts.join("; ");
}
