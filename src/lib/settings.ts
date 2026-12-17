/**
 * The academy's settings: its words, its header and its links to the
 * company's site, what is on, and how people sign in.
 *
 * Two ways to run the same academy. Run as your own code (the usual way),
 * they are the academy's own file, `academy.json` at the root of the
 * repository (fileSettings): change it and push. What it leaves out is on,
 * and its name and home page text fall back to the site's settings
 * (SITE_NAME, SITE_TAGLINE). Run by Monopane from a template
 * (MONOPANE_TEMPLATE is set), they are the project's template settings,
 * read from Monopane on each request and kept a few seconds, so a change
 * made in the admin area shows without a build; a preview deployment
 * (MONOPANE_DEPLOYMENT_TARGET=preview) shows their draft. The file has the
 * same shape as those settings: an academy Monopane ran from a template
 * and turned into your own code gets them written into it.
 *
 * Every value is checked here before it reaches a page, whatever its
 * source: an address must be https://, text is plain text cut to length.
 * Anything else is dropped, so no setting can carry markup or a script.
 * This file has no imports on purpose, so it can be tested anywhere.
 */

/**
 * The version of the settings' shape this code reads. Monopane answers in
 * it, whatever version it stores, so a new version of the academy and the
 * settings it needs arrive together and an older one keeps working until
 * it is moved. Raised only with Monopane's own (a release that changes a
 * setting's shape migrates the stored settings to it).
 */
export const SETTINGS_VERSION = 1;

/** What can be turned off. */
export interface Features {
	/** The course catalogue on the home page, and the catalogue for agents (/catalog.json, /llms.txt). */
	catalog: boolean;
	/** Learning paths (/paths/...). */
	paths: boolean;
	/** Prices and buying courses. */
	selling: boolean;
	/** A certificate when a course or a path is completed. */
	certificates: boolean;
	/** Users may give their own AI agent a key (/my-learning/agent). */
	userConnector: boolean;
	/** The admin area's tab for sending a course to another learning platform. */
	dispatches: boolean;
	/** Access codes: /redeem, and the links to it on a paid course and My learning. */
	accessCodes: boolean;
}

/** A link to the company's own site, in the header. */
export interface NavigationLink {
	label: string;
	/** An https address. */
	url: string;
}

/**
 * Links to the company's own website in the academy's header, after its own:
 * up to six, and one call to action shown as a button. Empty: none.
 */
export interface Navigation {
	links: NavigationLink[];
	action: NavigationLink | null;
}

/**
 * How the header is drawn: `bar`, the full width of the page, or
 * `floating`, inset from its edges with rounded corners over a see-through
 * ground (SiteHeader).
 */
export type HeaderStyle = "bar" | "floating";

/** The most links the header carries, its call to action aside. */
export const MAX_NAVIGATION_LINKS = 6;

export interface Settings {
	/** The template Monopane runs the academy from; null when it runs as code of its own. */
	template: string | null;
	/**
	 * The academy's language, a BCP 47 tag: its pages' when a visitor's
	 * browser asks for none it offers, and the one its name and home page
	 * text are written in. `en` when not set.
	 */
	language: string;
	/** The languages its pages are offered in (src/lib/i18n.ts); always holds `language`. */
	languages: string[];
	/** The home page's heading; null: the academy's name. */
	heading: string | null;
	/** The home page's text; null: none. */
	text: string | null;
	/** The icon browsers show in a tab: an https address, or null for the academy's own. */
	iconUrl: string | null;
	termsUrl: string | null;
	privacyUrl: string | null;
	/** How the header is drawn. */
	header: { style: HeaderStyle };
	/** Links to the company's own website in the header. */
	navigation: Navigation;
	features: Features;
	signIn: { emailLink: boolean; singleSignOn: boolean; access: Access };
}

/**
 * Who may see the academy: `open`, anyone reads the catalogue and taking a
 * course asks for a sign-in; `signed_in`, every page asks for a sign-in
 * first (src/lib/sign-in.ts, `staysOpen`) and anyone with an email address
 * can make an account.
 */
export type Access = "open" | "signed_in" | "invited";

const ACCESS: readonly Access[] = ["open", "signed_in", "invited"];

/** Everything on: how the academy runs as code of its own. */
export const ALL_ON: Features = {
	catalog: true,
	paths: true,
	selling: true,
	certificates: true,
	userConnector: true,
	dispatches: true,
	accessCodes: true,
};

export function codeSettings(tagline: string): Settings {
	return {
		template: null,
		language: "en",
		languages: ["en"],
		heading: null,
		text: tagline || null,
		iconUrl: null,
		termsUrl: null,
		privacyUrl: null,
		header: { style: "bar" },
		navigation: { links: [], action: null },
		features: { ...ALL_ON },
		signIn: { emailLink: true, singleSignOn: true, access: "open" },
	};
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

/** Plain text: no control characters but line breaks, at most `max` characters. */
function plain(value: unknown, max: number, multiline = false): string | null {
	if (typeof value !== "string") return null;
	const kept = multiline
		? value
				.replace(/\r\n?/g, "\n")
				.replace(/[^\P{C}\n]/gu, "")
				.replace(/\n{3,}/g, "\n\n")
		: value.replace(/\p{C}/gu, "").replace(/\s+/g, " ");
	const text = kept.trim();
	return text ? text.slice(0, max) : null;
}

/** A link with a label and an https address, or null. */
function navigationLink(value: unknown): NavigationLink | null {
	const r = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const label = plain(r.label, 40);
	const url = httpsUrl(r.url);
	return label && url ? { label, url } : null;
}

/** The header's links to the company's site, each checked; what is wrong is left out. */
function readNavigation(raw: unknown): Navigation {
	const links = Array.isArray(section(raw, "navigation").links)
		? (section(raw, "navigation").links as unknown[])
		: [];
	return {
		links: links
			.map(navigationLink)
			.filter((link): link is NavigationLink => link !== null)
			.slice(0, MAX_NAVIGATION_LINKS),
		action: navigationLink(section(raw, "navigation").action),
	};
}

/** A BCP 47 tag ("fr", "pt-BR"), or null. Which tags the academy has words for is src/lib/i18n.ts's. */
function languageTag(value: unknown): string | null {
	return typeof value === "string" &&
		/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value) &&
		value.length <= 35
		? value
		: null;
}

function flag(value: unknown, otherwise: boolean): boolean {
	return typeof value === "boolean" ? value : otherwise;
}

/** What a template's academy has on when its settings say nothing: as Monopane's defaults. */
const TEMPLATE_DEFAULTS: Features = { ...ALL_ON, userConnector: false, dispatches: false };

function section(raw: unknown, name: string): Record<string, unknown> {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	return (r[name] && typeof r[name] === "object" ? r[name] : {}) as Record<string, unknown>;
}

/** The settings document, checked value by value; `defaults` for what is missing or wrong. */
function readSettings(
	raw: unknown,
	template: string | null,
	defaults: Features,
	text: string | null,
): Settings {
	const look = section(raw, "look");
	const words = section(raw, "words");
	const features = section(raw, "features");
	const signIn = section(raw, "signIn");
	const language = languageTag(words.language) ?? "en";
	const offered = Array.isArray(words.languages)
		? words.languages.flatMap((tag) => languageTag(tag) ?? [])
		: [];
	const settings: Settings = {
		template,
		language,
		languages: [...new Set([language, ...offered])],
		heading: plain(words.heading, 120),
		text,
		iconUrl: httpsUrl(look.iconUrl),
		termsUrl: httpsUrl(words.termsUrl),
		privacyUrl: httpsUrl(words.privacyUrl),
		header: { style: section(raw, "header").style === "floating" ? "floating" : "bar" },
		navigation: readNavigation(raw),
		features: {
			catalog: flag(features.catalog, defaults.catalog),
			paths: flag(features.paths, defaults.paths),
			selling: flag(features.selling, defaults.selling),
			certificates: flag(features.certificates, defaults.certificates),
			userConnector: flag(features.userConnector, defaults.userConnector),
			dispatches: flag(features.dispatches, defaults.dispatches),
			accessCodes: flag(features.accessCodes, defaults.accessCodes),
		},
		signIn: {
			emailLink: flag(signIn.emailLink, true),
			singleSignOn: flag(signIn.singleSignOn, true),
			// Left out is open; a value this version does not know is closed.
			access:
				signIn.access === undefined
					? "open"
					: (ACCESS.find((value) => value === signIn.access) ?? "signed_in"),
		},
	};
	// Someone must be able to sign in.
	if (!settings.signIn.emailLink && !settings.signIn.singleSignOn) settings.signIn.emailLink = true;
	return settings;
}

/**
 * Settings from what Monopane answers (`GET /projects/{id}/template-settings`),
 * checked value by value. A value that is missing or wrong takes the same
 * default Monopane gives it. When the header's links come from the company's
 * Sanity (Settings, Sanity), Monopane answers them in `navigationSource`, in
 * place of the copied `navigation`.
 */
export function templateSettings(template: string, raw: unknown): Settings {
	const settings = readSettings(
		raw,
		template,
		TEMPLATE_DEFAULTS,
		plain(section(raw, "words").text, 600, true),
	);
	const sourced = section(raw, "navigationSource");
	if (Object.keys(sourced).length > 0) settings.navigation = readNavigation(sourced);
	return settings;
}

/** Who may see the academy, as this copy last read it from Monopane. */
let lastAccess: Access | null = null;

/**
 * Who may see a template's academy: as its settings say, or, when they could
 * not be read (`raw` null), as this copy last read them, and closed when it
 * never did. Who gets in fails closed.
 */
export function accessOf(settings: Settings, raw: unknown): Access {
	if (raw === null) return lastAccess ?? "signed_in";
	lastAccess = settings.signIn.access;
	return lastAccess;
}

/**
 * Settings from the academy's own file (`academy.json`), run as its own
 * code: the same document, checked the same way. What it leaves out is on.
 * Its text is the home page's when it gives one ("" for none); null or
 * left out, the site's tagline (SITE_TAGLINE) is.
 */
export function fileSettings(raw: unknown, tagline: string): Settings {
	const given = section(raw, "words").text;
	const text = typeof given === "string" ? plain(given, 600, true) : tagline || null;
	return readSettings(raw, null, ALL_ON, text);
}

/** The brand values among what Monopane answers: what lib/brand.ts takes. */
export function brandOf(raw: unknown): Record<string, unknown> {
	const sourcedLogo = httpsUrl(section(raw, "navigationSource").logoUrl);
	return {
		...section(raw, "look"),
		...(sourcedLogo ? { logoUrl: sourcedLogo } : {}),
		name: section(raw, "words").name,
	};
}
