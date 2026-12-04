/**
 * The academy's settings: its words, what is on, and how people sign in.
 *
 * Two ways to run the same academy. Run as your own code (the usual way),
 * the words come from the site's settings (SITE_NAME, SITE_TAGLINE) and
 * everything is on: change the code to change the rest. Run by Monopane
 * from a template (MONOPANE_TEMPLATE is set), they are the project's
 * template settings, read from Monopane on each request and kept a few
 * seconds, so a change made in the admin area shows without a build; a
 * preview deployment (MONOPANE_DEPLOYMENT_TARGET=preview) shows their
 * draft.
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
}

export interface Settings {
	/** The template Monopane runs the academy from; null when it runs as code of its own. */
	template: string | null;
	/** The home page's heading; null: the academy's name. */
	heading: string | null;
	/** The home page's text; null: none. */
	text: string | null;
	/** The icon browsers show in a tab: an https address, or null for the academy's own. */
	iconUrl: string | null;
	termsUrl: string | null;
	privacyUrl: string | null;
	features: Features;
	signIn: { emailLink: boolean; singleSignOn: boolean };
}

/** Everything on: how the academy runs as code of its own. */
export const ALL_ON: Features = {
	catalog: true,
	paths: true,
	selling: true,
	certificates: true,
	userConnector: true,
	dispatches: true,
};

export function codeSettings(tagline: string): Settings {
	return {
		template: null,
		heading: null,
		text: tagline || null,
		iconUrl: null,
		termsUrl: null,
		privacyUrl: null,
		features: { ...ALL_ON },
		signIn: { emailLink: true, singleSignOn: true },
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

function flag(value: unknown, otherwise: boolean): boolean {
	return typeof value === "boolean" ? value : otherwise;
}

/**
 * Settings from what Monopane answers (`GET /projects/{id}/template-settings`),
 * checked value by value. A value that is missing or wrong takes the same
 * default Monopane gives it.
 */
export function templateSettings(template: string, raw: unknown): Settings {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const section = (name: string) =>
		(r[name] && typeof r[name] === "object" ? r[name] : {}) as Record<string, unknown>;
	const look = section("look");
	const words = section("words");
	const features = section("features");
	const signIn = section("signIn");
	const settings: Settings = {
		template,
		heading: plain(words.heading, 120),
		text: plain(words.text, 600, true),
		iconUrl: httpsUrl(look.iconUrl),
		termsUrl: httpsUrl(words.termsUrl),
		privacyUrl: httpsUrl(words.privacyUrl),
		features: {
			catalog: flag(features.catalog, true),
			paths: flag(features.paths, true),
			selling: flag(features.selling, true),
			certificates: flag(features.certificates, true),
			userConnector: flag(features.userConnector, false),
			dispatches: flag(features.dispatches, false),
		},
		signIn: {
			emailLink: flag(signIn.emailLink, true),
			singleSignOn: flag(signIn.singleSignOn, true),
		},
	};
	// Someone must be able to sign in.
	if (!settings.signIn.emailLink && !settings.signIn.singleSignOn) settings.signIn.emailLink = true;
	return settings;
}

/** The brand values among what Monopane answers: what lib/brand.ts takes. */
export function brandOf(raw: unknown): Record<string, unknown> {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const look = (r.look && typeof r.look === "object" ? r.look : {}) as Record<string, unknown>;
	const words = (r.words && typeof r.words === "object" ? r.words : {}) as Record<string, unknown>;
	return { ...look, name: words.name };
}
