/**
 * The academy's settings: what the Settings pages of the admin area do
 * (/admin/settings, and /admin/settings/domain for its domain).
 *
 * Run by Monopane from a template, the academy is set up here instead of in
 * code: light or dark, its logo and icon, its words, what is on and how
 * people sign in, kept by Monopane as one document (src/lib/settings.ts reads
 * it); its colours, typeface and corners are its own stylesheet's, which
 * Import brand writes from the company's website as a preview to promote.
 * Import brand also finds the logo, the name and the header's links: what it
 * found is shown first, then applied to the draft (or, run as your own code,
 * the whole look to the branding) or put in the form to edit. "Preview" keeps
 * the form as a draft, which only the preview address shows; "Save" makes it
 * live at once; "Discard draft" drops the draft. Run as your own code, only
 * the look applies here (the project's branding in Monopane, which the site
 * reads on every request); the rest is the code's.
 *
 * Monopane decides who may change what: owners and admins change settings
 * and the domain. Anyone else signed in sees them as text, never as a form
 * they cannot send.
 */
import { LANGUAGE_TAGS } from "../i18n";
import type { PageContext, PageResult } from "../pages";
import { SETTINGS_VERSION } from "../settings";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	longDate,
	minutesLeft,
	projectOf,
	signedIn,
	text,
} from "./pages";
import { unplainWords } from "./plain-words";

export const SETTINGS_PATH = "/admin/settings";
export const DOMAIN_PATH = `${SETTINGS_PATH}/domain`;
export const POINTS_PATH = `${SETTINGS_PATH}/points`;
export const TUTOR_PATH = `${SETTINGS_PATH}/tutor`;
export const AI_BUDGET_PATH = `${SETTINGS_PATH}/ai-budget`;
export const APPROVAL_PATH = `${SETTINGS_PATH}/approval`;
export const SANITY_PATH = `${SETTINGS_PATH}/sanity`;
export const WRITING_STYLE_PATH = `${SETTINGS_PATH}/writing-style`;

/** The tabs of the Settings pages. */
export function settingsTabs(path: string) {
	return [
		{ href: SETTINGS_PATH, label: "Site", current: path === SETTINGS_PATH },
		{ href: DOMAIN_PATH, label: "Domain", current: path.startsWith(DOMAIN_PATH) },
		{
			href: `${SETTINGS_PATH}/survey`,
			label: "Course survey",
			current: path.startsWith(`${SETTINGS_PATH}/survey`),
		},
		{ href: POINTS_PATH, label: "Points", current: path.startsWith(POINTS_PATH) },
		{ href: TUTOR_PATH, label: "Tutor", current: path.startsWith(TUTOR_PATH) },
		{ href: AI_BUDGET_PATH, label: "AI budget", current: path.startsWith(AI_BUDGET_PATH) },
		{ href: APPROVAL_PATH, label: "Approval", current: path.startsWith(APPROVAL_PATH) },
		{ href: SANITY_PATH, label: "Sanity", current: path.startsWith(SANITY_PATH) },
		{
			href: WRITING_STYLE_PATH,
			label: "Writing style",
			current: path.startsWith(WRITING_STYLE_PATH),
		},
	];
}

/** What Monopane says the signed-in person may do in the project. */
interface ApiProject {
	address: { name: string; url: string } | null;
	domains: string[];
	permissions?: string[];
}

/** The settings document, as Monopane answers it and takes it back. */
export interface SettingsDocument {
	look: {
		color: string | null;
		darkColor: string | null;
		headerColor: string | null;
		colorScheme: string;
		font: string | null;
		radius: number | null;
		tint: number | null;
		logoUrl: string | null;
		iconUrl: string | null;
	};
	words: {
		name: string | null;
		heading: string | null;
		text: string | null;
		termsUrl: string | null;
		privacyUrl: string | null;
		language: string;
		languages: string[];
	};
	header: { style: string };
	navigation: { links: NavigationLink[]; action: NavigationLink | null };
	features: Record<FeatureName, boolean>;
	signIn: Record<SignInName, boolean> & { access?: string };
}

interface ApiSettings extends SettingsDocument {
	isDraft: boolean;
	hasDraft: boolean;
	updatedAt: string | null;
	previewUrl?: string | null;
	/** The header's links from the company's Sanity (Settings, Sanity); null: the ones here. */
	navigationSource?: object | null;
}

/** A link to the company's own site in the academy's header. */
export interface NavigationLink {
	label: string;
	url: string;
}

/** How many links the header's navigation holds, its call to action aside. */
export const NAVIGATION_ROWS = 6;

interface ApiBranding {
	color: string | null;
	darkColor: string | null;
	headerColor: string | null;
	colorScheme: string;
	font: string | null;
	radius: number | null;
	tint: number | null;
	logoUrl: string | null;
	name: string | null;
	updatedAt: string | null;
}

export type FeatureName =
	| "catalog"
	| "paths"
	| "selling"
	| "certificates"
	| "userConnector"
	| "dispatches"
	| "accessCodes";
export type SignInName = "emailLink" | "singleSignOn";

/** What is on, in the order the page lists it, with what each means. */
export const FEATURES: { name: FeatureName; label: string; hint: string }[] = [
	{
		name: "catalog",
		label: "Catalogue",
		hint: "Every published course on the home page and at /courses. Off: people reach a course by its link, or from their own learning.",
	},
	{
		name: "paths",
		label: "Learning paths",
		hint: "Courses taken one after another, at /paths. Off: a path required of someone still shows to them.",
	},
	{
		name: "selling",
		label: "Selling courses",
		hint: "Prices, and buying a course with a card. Off: no price is shown and nothing can be bought.",
	},
	{
		name: "certificates",
		label: "Certificates",
		hint: "A certificate when someone completes a course or a path. Those already given can still be checked.",
	},
	{
		name: "userConnector",
		label: "People's own AI assistants",
		hint: "People may connect their own AI assistant to their learning here.",
	},
	{
		name: "dispatches",
		label: "Sending courses to other learning platforms",
		hint: "A tab on each course for sending it to another learning platform, such as a client's.",
	},
	{
		name: "accessCodes",
		label: "Access codes",
		hint: "People redeem a code you gave their company to get a course or path without paying. Off: the Redeem page and its links are gone.",
	},
];

export const SIGN_IN_METHODS: { name: SignInName; label: string; hint: string }[] = [
	{
		name: "emailLink",
		label: "A link by email",
		hint: "People type their email address and are sent a link that signs them in.",
	},
	{
		name: "singleSignOn",
		label: "Their company's sign-in",
		hint: "People whose company you have connected sign in with their work account instead.",
	},
];

/** Who may see the academy, with who gets in under each. */
export const ACCESS: { value: string; label: string; hint: string }[] = [
	{
		value: "open",
		label: "Everyone",
		hint: "Anyone can see the courses. People sign in to take one.",
	},
	{
		value: "signed_in",
		label: "Only people signed in",
		hint: "Every page asks people to sign in first. Anyone with an email address can make an account and get in. Prices show only once they are signed in. The page that checks a certificate or a certification, and links shared for review, stay open.",
	},
	{
		value: "invited",
		label: "Only people invited",
		hint: "Every page asks people to sign in first, and only people added under People, or who sign in through their company's single sign-on, get in. Anyone else is sent no email. Access codes then let no new person in.",
	},
];

/** The typefaces, by the name Monopane keeps, with the name people know. */
export const FONTS: { value: string; label: string }[] = [
	{ value: "schibsted-grotesk", label: "Schibsted Grotesk" },
	{ value: "inter", label: "Inter" },
	{ value: "dm-sans", label: "DM Sans" },
	{ value: "manrope", label: "Manrope" },
	{ value: "ibm-plex-sans", label: "IBM Plex Sans" },
	{ value: "plus-jakarta-sans", label: "Plus Jakarta Sans" },
	{ value: "outfit", label: "Outfit" },
	{ value: "source-serif-4", label: "Source Serif 4 (serif)" },
	{ value: "lora", label: "Lora (serif)" },
	{ value: "system", label: "Each reader's own system font" },
];

/** Light or dark, by what it does. */
export const COLOR_SCHEMES: { value: string; label: string }[] = [
	{ value: "auto", label: "Each reader's own setting" },
	{ value: "light", label: "Always light" },
	{ value: "dark", label: "Always dark" },
];

/** Corners, in rem, by how they look. */
export const CORNERS: { value: string; label: string }[] = [
	{ value: "0", label: "Square" },
	{ value: "0.25", label: "Slightly rounded" },
	{ value: "0.5", label: "Rounded" },
	{ value: "1", label: "Very rounded" },
	{ value: "1.5", label: "Round" },
];

/** The languages the academy's pages come in (its files in src/messages), by their English names. */
export const LANGUAGE_CHOICES: { value: string; label: string }[] = LANGUAGE_TAGS.map((tag) => ({
	value: tag,
	label: new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag,
}));

/** How the header is drawn (#640). */
export const HEADER_STYLES: { value: string; label: string }[] = [
	{ value: "bar", label: "A bar across the page" },
	{ value: "floating", label: "Floating, with rounded corners" },
];

/** How much of the main colour the greys carry, by how it looks. */
export const TINTS: { value: string; label: string }[] = [
	{ value: "0", label: "Neutral grey" },
	{ value: "0.006", label: "A hint of the main colour" },
	{ value: "0.02", label: "Tinted with the main colour" },
	{ value: "0.05", label: "Strongly tinted" },
];

/** Each choice's list, with the value already set added when it is not one of them. */
export function choices(
	list: { value: string; label: string }[],
	current: string,
): { value: string; label: string }[] {
	if (!current || list.some((choice) => choice.value === current)) return list;
	return [...list, { value: current, label: `As set before (${current})` }];
}

const blank = (value: string) => (value === "" ? null : value);
const amount = (value: string): number | string | null => {
	if (value === "") return null;
	const n = Number(value);
	// Not a number: sent as typed, so Monopane names the field that is wrong.
	return Number.isFinite(n) ? n : value;
};

/** The settings document a form describes. An empty field is unset; a box not ticked is off. */
export function documentFrom(form: FormData): SettingsDocument {
	const on = (name: string) => text(form, name) === "on";
	return {
		look: {
			color: blank(text(form, "look.color").toLowerCase()),
			darkColor: blank(text(form, "look.darkColor").toLowerCase()),
			headerColor: blank(text(form, "look.headerColor").toLowerCase()),
			colorScheme: text(form, "look.colorScheme") || "auto",
			font: blank(text(form, "look.font")),
			radius: amount(text(form, "look.radius")) as number | null,
			tint: amount(text(form, "look.tint")) as number | null,
			logoUrl: blank(text(form, "look.logoUrl")),
			iconUrl: blank(text(form, "look.iconUrl")),
		},
		words: {
			name: blank(text(form, "words.name")),
			heading: blank(text(form, "words.heading")),
			text: blank(text(form, "words.text")),
			termsUrl: blank(text(form, "words.termsUrl")),
			privacyUrl: blank(text(form, "words.privacyUrl")),
			language: text(form, "words.language") || "en",
			languages: form
				.getAll("words.languages")
				.filter((tag): tag is string => typeof tag === "string"),
		},
		header: { style: text(form, "header.style") || "bar" },
		navigation: navigationFrom(form),
		features: Object.fromEntries(
			FEATURES.map((feature) => [feature.name, on(`features.${feature.name}`)]),
		) as Record<FeatureName, boolean>,
		signIn: {
			...(Object.fromEntries(
				SIGN_IN_METHODS.map((method) => [method.name, on(`signIn.${method.name}`)]),
			) as Record<SignInName, boolean>),
			access: text(form, "signIn.access") || "open",
		},
	};
}

/**
 * The header's links from the form's rows: a row with neither a label nor an
 * address is left out; one with only one of them is sent as it is, so
 * Monopane names what is missing.
 */
function navigationFrom(form: FormData): SettingsDocument["navigation"] {
	const row = (prefix: string): NavigationLink | null => {
		const label = text(form, `${prefix}.label`);
		const url = text(form, `${prefix}.url`);
		return label || url ? { label, url } : null;
	};
	const links: NavigationLink[] = [];
	for (let i = 0; i < NAVIGATION_ROWS; i++) {
		const link = row(`navigation.links.${i}`);
		if (link) links.push(link);
	}
	return { links, action: row("navigation.action") };
}

/** A document as the form's values, by field name: what the form shows. */
export function valuesOf(document: SettingsDocument): Record<string, string> {
	const values: Record<string, string> = {};
	for (const section of ["look", "words", "header", "features", "signIn"] as const) {
		for (const [name, value] of Object.entries(document[section] ?? {})) {
			values[`${section}.${name}`] =
				typeof value === "boolean" ? (value ? "on" : "") : value === null ? "" : String(value);
		}
	}
	// The languages offered, as the boxes ticked: "en,fr".
	values["words.language"] ||= "en";
	values["words.languages"] ||= values["words.language"];
	values["look.colorScheme"] ||= "auto";
	values["header.style"] ||= "bar";
	values["signIn.access"] ||= "open";
	const links = document.navigation?.links ?? [];
	for (let i = 0; i < NAVIGATION_ROWS; i++) {
		values[`navigation.links.${i}.label`] = links[i]?.label ?? "";
		values[`navigation.links.${i}.url`] = links[i]?.url ?? "";
	}
	values["navigation.action.label"] = document.navigation?.action?.label ?? "";
	values["navigation.action.url"] = document.navigation?.action?.url ?? "";
	return values;
}

/** What the project's branding holds, as the form's names (the look and the name). */
const BRANDING_FIELDS: Record<string, string> = {
	color: "look.color",
	darkColor: "look.darkColor",
	headerColor: "look.headerColor",
	colorScheme: "look.colorScheme",
	font: "look.font",
	radius: "look.radius",
	tint: "look.tint",
	logoUrl: "look.logoUrl",
	name: "words.name",
};

/**
 * Each refused value by the form field it came from, and what is left over
 * (a value the form has no field for), to show at the top of the page.
 */
export function fieldErrors(
	failure: AdminRequestFailed,
	fieldNames: readonly string[],
): { errors: Record<string, string>; rest: string | undefined } {
	const errors: Record<string, string> = {};
	const unplaced: string[] = [];
	for (const { field, message } of failure.fields) {
		const name = BRANDING_FIELDS[field] ?? field;
		if (fieldNames.includes(name)) errors[name] ??= message;
		else unplaced.push(message);
	}
	if (failure.fields.length === 0) return { errors, rest: failure.message };
	const count = Object.keys(errors).length;
	const summary =
		count > 0
			? `${count === 1 ? "One setting was" : `${count} settings were`} not saved: see the ${count === 1 ? "field" : "fields"} marked below.`
			: undefined;
	return { errors, rest: [summary, ...unplaced].filter(Boolean).join(" ") || undefined };
}

/** Every field of the settings form, by name. */
export const FIELD_NAMES = Object.keys(
	valuesOf({
		look: {
			color: null,
			darkColor: null,
			headerColor: null,
			colorScheme: "auto",
			font: null,
			radius: null,
			tint: null,
			logoUrl: null,
			iconUrl: null,
		},
		words: {
			name: null,
			heading: null,
			text: null,
			termsUrl: null,
			privacyUrl: null,
			language: "en",
			languages: ["en"],
		},
		header: { style: "bar" },
		navigation: { links: [], action: null },
		features: Object.fromEntries(FEATURES.map((f) => [f.name, false])) as Record<
			FeatureName,
			boolean
		>,
		signIn: { emailLink: true, singleSignOn: true, access: "open" },
	}),
);

/** Email providers whose domain says nothing about the person's company. */
const FREE_MAIL = new Set([
	"gmail.com",
	"googlemail.com",
	"outlook.com",
	"hotmail.com",
	"live.com",
	"yahoo.com",
	"icloud.com",
	"me.com",
	"proton.me",
	"protonmail.com",
	"aol.com",
	"gmx.com",
	"example.com",
]);

/** The domain of someone's work address, to start the suggestion from; empty for a personal one. */
export function workDomain(email: string | undefined): string {
	const domain = email?.split("@")[1]?.trim().toLowerCase() ?? "";
	return domain && !FREE_MAIL.has(domain) ? domain : "";
}

/** One setting as it reads in a sentence, for someone who may not change it. */
function shown(value: string, otherwise: string): string {
	return value === "" ? otherwise : value;
}

/**
 * The look's values an academy run by Monopane takes from its own stylesheet
 * instead: Import brand writes them there, as a preview to promote. Its
 * Settings keep the simple values (light or dark, logo, icon).
 */
const THEME_FIELDS = [
	"look.color",
	"look.darkColor",
	"look.headerColor",
	"look.font",
	"look.radius",
	"look.tint",
];
const THEME_ROWS = new Set([
	"Main colour",
	"Dark mode colour",
	"Header colour",
	"Typeface",
	"Corners",
	"Greys",
]);

/** The settings as text, by section: what someone who may not change them sees. */
export function summaryOf(
	values: Record<string, string>,
	template: boolean,
): { title: string; items: { name: string; value: string }[] }[] {
	const label = (list: { value: string; label: string }[], value: string, otherwise: string) =>
		value === "" ? otherwise : (list.find((choice) => choice.value === value)?.label ?? value);
	const onOff = (name: string) => (values[name] === "on" ? "On" : "Off");
	const look = {
		title: "Look",
		items: [
			{ name: "Main colour", value: shown(values["look.color"] ?? "", "The site's own") },
			{
				name: "Dark mode colour",
				value: shown(values["look.darkColor"] ?? "", "The main colour"),
			},
			{
				name: "Header colour",
				value: shown(values["look.headerColor"] ?? "", "None: the page's own"),
			},
			{
				name: "Light or dark",
				value: label(COLOR_SCHEMES, values["look.colorScheme"] ?? "", "Each reader's own setting"),
			},
			{
				name: "Typeface",
				value: label(FONTS, values["look.font"] ?? "", "The site's own"),
			},
			{ name: "Corners", value: label(CORNERS, values["look.radius"] ?? "", "The site's own") },
			{ name: "Greys", value: label(TINTS, values["look.tint"] ?? "", "The site's own") },
			{ name: "Logo", value: shown(values["look.logoUrl"] ?? "", "None") },
			...(template ? [{ name: "Icon", value: shown(values["look.iconUrl"] ?? "", "None") }] : []),
		],
	};
	const name = { name: "Name", value: shown(values["words.name"] ?? "", "The project's name") };
	if (!template) return [{ ...look, items: [name, ...look.items] }];
	return [
		{ ...look, items: look.items.filter((item) => !THEME_ROWS.has(item.name)) },
		{
			title: "Words",
			items: [
				name,
				{ name: "Heading", value: shown(values["words.heading"] ?? "", "Welcome, and the name") },
				{ name: "Text", value: shown(values["words.text"] ?? "", "None") },
				{ name: "Terms page", value: shown(values["words.termsUrl"] ?? "", "None") },
				{ name: "Privacy page", value: shown(values["words.privacyUrl"] ?? "", "None") },
			],
		},
		{
			title: "Languages",
			items: [
				{
					name: "The site's language",
					value: label(LANGUAGE_CHOICES, values["words.language"] ?? "", "English"),
				},
				{
					name: "Offered to visitors",
					value: (values["words.languages"] ?? "")
						.split(",")
						.filter(Boolean)
						.map((tag) => label(LANGUAGE_CHOICES, tag, tag))
						.join(", "),
				},
			],
		},
		{
			title: "Header",
			items: [
				{
					name: "Style",
					value: label(HEADER_STYLES, values["header.style"] ?? "", "A bar across the page"),
				},
				...Array.from({ length: NAVIGATION_ROWS }, (_, i) => ({
					name: values[`navigation.links.${i}.label`] ?? "",
					value: values[`navigation.links.${i}.url`] ?? "",
				})).filter((item) => item.name || item.value),
				...(values["navigation.action.label"]
					? [
							{
								name: `Button: ${values["navigation.action.label"]}`,
								value: values["navigation.action.url"] ?? "",
							},
						]
					: []),
			].concat(
				values["navigation.links.0.label"] || values["navigation.action.label"]
					? []
					: [{ name: "Links", value: "None" }],
			),
		},
		{
			title: "What is on",
			items: FEATURES.map((feature) => ({
				name: feature.label,
				value: onOff(`features.${feature.name}`),
			})),
		},
		{
			title: "Signing in",
			items: [
				{
					name: "Who can see the site",
					value: label(ACCESS, values["signIn.access"] ?? "", "Everyone"),
				},
				...SIGN_IN_METHODS.map((method) => ({
					name: method.label,
					value: onOff(`signIn.${method.name}`),
				})),
			],
		},
	];
}

// --- The settings page --------------------------------------------------------

export interface SettingsData extends AdminPage {
	/** Run by Monopane from a template: every setting is here. Otherwise only the look. */
	template: boolean;
	/** The signed-in person may change them; otherwise they are shown as text. */
	canChange: boolean;
	/** Only people invited, and nobody to let in: no user and no single sign-on (#1025). */
	nobodyInvited: boolean;
	/** Changes are waiting as a draft; the form shows them. */
	hasDraft: boolean;
	/** Where the draft shows; null until the academy has a preview address. */
	previewUrl: string | null;
	/** The header's links come from Sanity: the ones here are what it goes back to. */
	fromSanity: boolean;
	values: Record<string, string>;
	/** What is wrong with each refused value, by field name. */
	errors: Record<string, string>;
	summary: { title: string; items: { name: string; value: string }[] }[];
	/** The address Import brand starts from: the domain of the person's work email. */
	importAddress: string;
	/** The newest import while it runs: its website and the seconds since it started. */
	importing: { domain: string; seconds: number } | null;
	/** What the newest import found, to apply or edit; null otherwise. */
	imported: ImportView | null;
	/** Why the newest import found nothing; null otherwise. */
	importFailed: string | null;
	/** "4 December 2026"; null if they were never changed. */
	updatedOn: string | null;
}

const can = (project: ApiProject, permission: string) =>
	project.permissions?.includes(permission) ?? false;

/** The settings and the person's rights, as Monopane has them now. */
async function current(api: AdminApi, template: boolean) {
	const project = await projectOf<ApiProject>(api);
	if (template) {
		// The draft when there is one: what the person was working on.
		const settings = await api.get<ApiSettings>("/template-settings", {
			preview: "true",
			// In the shape this academy reads (lib/settings.ts), whatever version Monopane is on.
			settingsVersion: SETTINGS_VERSION,
		});
		return {
			project,
			values: valuesOf(settings),
			hasDraft: settings.hasDraft,
			previewUrl: settings.previewUrl ?? null,
			fromSanity: Boolean(settings.navigationSource),
			updatedAt: settings.updatedAt,
			canChange: can(project, "project.template_settings.manage"),
		};
	}
	const branding = await api.get<ApiBranding>("/branding");
	const values: Record<string, string> = {};
	for (const [field, name] of Object.entries(BRANDING_FIELDS)) {
		const value = branding[field as keyof ApiBranding];
		values[name] = value === null || value === undefined ? "" : String(value);
	}
	return {
		project,
		values,
		hasDraft: false,
		previewUrl: null,
		fromSanity: false,
		updatedAt: branding.updatedAt,
		canChange: can(project, "project.branding.manage"),
	};
}

// --- Import brand -----------------------------------------------------------------

/** What Monopane answers to an import (`POST /branding/import`). */
interface ApiImport {
	domain: string;
	url: string;
	proposal: {
		color: string | null;
		darkColor?: string | null;
		headerColor?: string | null;
		colorScheme: string;
		font: string | null;
		radius: number | null;
		tint: number | null;
		logoUrl: string | null;
		name: string | null;
		reasons: Record<string, string | null>;
		sources: Record<string, { type: string } | null>;
	};
	typeface: { heading: string | null; body: string | null };
	navigation: { links: NavigationLink[]; action: NavigationLink | null };
	/** How the website's header is drawn (#640). */
	header?: { style: string };
	/** What the website is built with (`nuxt`, `next`, `astro`, ..., `other`). */
	site?: { framework: string };
	checked: boolean;
	/** Run by Monopane: the look written into the academy's own stylesheet, built as a preview. */
	source?: { previewUrl: string; diff: string } | null;
}

/** An import Monopane runs as a job (`background: true`), which carries on when the person leaves. */
interface ApiJob {
	status: "pending" | "running" | "completed" | "failed" | "cancelled";
	payload: { domain?: string };
	result: ApiImport | null;
	error: string | null;
	createdAt: string;
	completedAt: string | null;
}

/** Still running after this long, an import was cut short (Monopane restarted under it). */
const IMPORT_STALLED_SECONDS = 120;
/** How long a finished import stays on the page, unless the settings change after it. */
const IMPORT_SHOWN_FOR_MS = 24 * 60 * 60 * 1000;

/**
 * The newest import, as the page shows it: running, what it found, or why
 * it found nothing. One that ended over a day ago, or before the settings
 * last changed (it was applied, or something else was saved), is not shown.
 */
async function newestImport(
	api: AdminApi,
	changedAt: string | null,
	template: boolean,
	source: string,
) {
	const shown = {
		domain: null as string | null,
		importing: null as SettingsData["importing"],
		imported: null as ImportView | null,
		importFailed: null as string | null,
	};
	let job: ApiJob | undefined;
	try {
		job = (await api.get<{ data: ApiJob[] }>("/jobs", { type: "brand_import", limit: 1 })).data[0];
	} catch (failure) {
		// Someone Monopane does not let read it sees none.
		if (!(failure instanceof AdminRequestFailed)) throw failure;
	}
	if (!job || job.status === "cancelled") return shown;
	const domain = job.payload.domain ?? "your website";
	shown.domain = domain;
	const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(job.createdAt)) / 1000));
	const running = job.status === "pending" || job.status === "running";
	if (running && seconds < IMPORT_STALLED_SECONDS) {
		shown.importing = { domain, seconds };
		return shown;
	}
	const ended = Date.parse(job.completedAt ?? job.createdAt);
	if (Date.now() - ended > IMPORT_SHOWN_FOR_MS || (changedAt && Date.parse(changedAt) > ended)) {
		return shown;
	}
	if (job.status === "completed" && job.result) {
		shown.imported = importView(job.result, template, source);
	} else if (running) {
		shown.importFailed = `The import of ${domain} stopped before it finished. Try again.`;
	} else {
		shown.importFailed =
			job.error && unplainWords(job.error).length === 0
				? job.error
				: `${domain} could not be read. Try again, or set the branding by hand.`;
	}
	return shown;
}

/** One value found, as the page shows it. */
export interface ImportRow {
	name: string;
	/** The value in words; null when nothing was found. */
	value: string | null;
	/** A colour to show beside it (#rrggbb), for the main colour. */
	swatch: string | null;
	/** An image to show beside it, for the logo. */
	image: string | null;
	/** Why, in a sentence. */
	reason: string | null;
	/** Where it came from, in words. */
	source: string | null;
}

/** What an import found, as the Settings page shows it before it is used. */
export interface ImportView {
	domain: string;
	rows: ImportRow[];
	links: NavigationLink[];
	action: NavigationLink | null;
	/** A small picture of the academy's header with what was found: checked values only. */
	preview: {
		dark: boolean;
		/** The header's own colour, when one was found, and the text on it. */
		header: string | null;
		onHeader: string | null;
		color: string;
		/** The text on the button: black or white, whichever reads. */
		onColor: string;
		radius: string;
		fontFamily: string;
		logoUrl: string | null;
		name: string;
	};
	/** The values to use, as the settings form's fields: sent back with Apply or Edit first. */
	fields: Record<string, string>;
	/**
	 * Run by Monopane: the preview of the academy with the website's look in
	 * its own stylesheet, and what changed in it; null when none was made.
	 */
	source: { previewUrl: string; diff: string } | null;
	/** "Bring your own header": a prompt for the person's coding agent. */
	ownHeader: string;
}

/**
 * Each framework a website may be built with: its name, how its header comes
 * into the academy (Astro's integration for it), and where the header usually
 * is in its repository. A site builder's header is no component: it is rebuilt.
 */
const FRAMEWORKS: Record<string, { name: string; add: string; where: string }> = {
	nuxt: {
		name: "Nuxt (Vue)",
		add: "Add Astro's Vue integration: npx astro add vue.",
		where:
			"In a Nuxt repository the header is usually in components/ or app/components/ (AppHeader.vue, TheHeader.vue, Navbar.vue), used from layouts/default.vue or app.vue.",
	},
	next: {
		name: "Next.js (React)",
		add: "Add Astro's React integration: npx astro add react.",
		where:
			"In a Next.js repository the header is usually in components/ or app/ (Header.tsx, Navbar.tsx), used from app/layout.tsx or pages/_app.tsx.",
	},
	astro: {
		name: "Astro",
		add: "No integration is needed: it is an Astro component already.",
		where: "In an Astro repository the header is usually src/components/Header.astro.",
	},
	sveltekit: {
		name: "SvelteKit (Svelte)",
		add: "Add Astro's Svelte integration: npx astro add svelte.",
		where:
			"In a SvelteKit repository the header is usually in src/lib/components/ (Header.svelte), used from src/routes/+layout.svelte.",
	},
	gatsby: {
		name: "Gatsby (React)",
		add: "Add Astro's React integration: npx astro add react.",
		where:
			"In a Gatsby repository the header is usually src/components/header.js, used from src/components/layout.js.",
	},
	webflow: {
		name: "Webflow",
		add: "Webflow's header is not a component to import: rebuild it as an Astro component from the live site's markup and styles.",
		where: "",
	},
	wordpress: {
		name: "WordPress",
		add: "A WordPress theme's header is PHP, not a component to import: rebuild it as an Astro component from the live site's markup and styles.",
		where: "",
	},
};

/**
 * The prompt that takes the website's own header onto the academy (DESIGN.md,
 * "Bring your own header"): in a copy of the starter, or, run by Monopane
 * from its template, in the academy's own source at `source` (its commits).
 */
export function ownHeaderPrompt(
	url: string,
	framework: string | undefined,
	links: NavigationLink[],
	action: NavigationLink | null,
	logoUrl: string | null,
	source: string | null = null,
): string {
	const known = FRAMEWORKS[framework ?? ""];
	const lines = [
		"Put my company's website header on this site, in place of its own.",
		"",
		...(source
			? [
					'Monopane runs this site from its template and keeps its source. Follow the monopane-own-header skill (npx skills add monopane-io/agent-skills), its steps for a site on a template, and the source\'s DESIGN.md, section "Bring your own header".',
					`The site's source: ${source} (the newest commit is the first). You need a key of this project that can deploy, made in the project's settings in the Monopane console.`,
				]
			: [
					'This repository is a copy of Monopane\'s Astro starter. Follow its DESIGN.md, section "Bring your own header", and the monopane-own-header skill (npx skills add monopane-io/agent-skills).',
				]),
		"",
		`The website: ${url}`,
		source
			? `Built with: ${known?.name ?? "not known"}. Rebuild its header as an Astro component from the live site's markup and styles: the site's packages and build settings stay Monopane's template's.`
			: known
				? `Built with: ${known.name}. ${known.add}`
				: "Built with: not known. If its header is a Vue, React or Svelte component, add Astro's integration for it (npx astro add vue, react or svelte); otherwise rebuild it as an Astro component from the live site's markup and styles.",
		...(!source && known?.where ? [known.where] : []),
		...(links.length > 0
			? [`Its header's links: ${links.map((l) => `${l.label} (${l.url})`).join(", ")}`]
			: []),
		...(action ? [`Its call to action: ${action.label} (${action.url})`] : []),
		...(logoUrl ? [`Its logo: ${logoUrl}`] : []),
		"",
		source
			? "1. Rebuild the header as an Astro component from the live site's markup and styles, with its logo and links."
			: "1. Bring the header component in: from the website's repository, or a package it shares, if you can reach one; otherwise rebuild it from the live site's markup. Tell me which you did.",
		"2. Render it in src/components/company/Header.astro, point the SiteHeader import of src/layouts/Base.astro at that file and leave src/components/blocks/SiteHeader.astro as it is. Give it academyNav(Astro) from src/lib/academy-nav.ts: the site's pages, the signed-in person, Sign in and Sign out. Keep every one reachable on a wide window and on a phone.",
		"3. Keep the rules DESIGN.md gives for it: no cookie with a Domain, no shared page that depends on a cookie, Sign out as a form that posts.",
		source
			? "4. Run npm test, npm run check and npm run build, then commit the files you changed on top of the newest commit, so a preview deployment shows it."
			: "4. Run npm test, npm run check and npm run build, then push a branch so a preview deployment shows it.",
	];
	return lines.join("\n");
}

const FONT_FAMILIES: Record<string, string> = {
	"schibsted-grotesk": '"Schibsted Grotesk Variable"',
	inter: '"Inter Variable"',
	"dm-sans": '"DM Sans Variable"',
	manrope: '"Manrope Variable"',
	"ibm-plex-sans": '"IBM Plex Sans Variable"',
	"plus-jakarta-sans": '"Plus Jakarta Sans Variable"',
	outfit: '"Outfit Variable"',
	"source-serif-4": '"Source Serif 4 Variable", Georgia, serif',
	lora: '"Lora Variable", Georgia, serif',
	system: "system-ui",
};

const HEX = /^#[0-9a-f]{6}$/;

/** Black or white, whichever reads better on a colour (WCAG's luminance). */
function textOn(hex: string): string {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

const SOURCES: Record<string, string> = {
	page: "Read from your website",
	model: "Chosen from a screenshot of your website",
};

/** The nearest of a list's values to a number, by its label. */
function nearest(list: { value: string; label: string }[], value: number): string {
	return [...list].sort(
		(a, b) => Math.abs(Number(a.value) - value) - Math.abs(Number(b.value) - value),
	)[0]?.label as string;
}

/**
 * An import's answer as the page shows it, every value checked again before
 * it reaches the page. `sourceUrl`: a template's academy's own source (its
 * commits' address), for the prompt.
 */
export function importView(
	found: ApiImport,
	template = false,
	sourceUrl: string | null = null,
): ImportView {
	const p = found.proposal;
	const color = typeof p.color === "string" && HEX.test(p.color) ? p.color : null;
	const darkColor = typeof p.darkColor === "string" && HEX.test(p.darkColor) ? p.darkColor : null;
	const headerColor =
		typeof p.headerColor === "string" && HEX.test(p.headerColor) ? p.headerColor : null;
	const scheme = p.colorScheme === "dark" || p.colorScheme === "light" ? p.colorScheme : "auto";
	const font = p.font && FONT_FAMILIES[p.font] ? p.font : null;
	const radius = typeof p.radius === "number" && p.radius >= 0 && p.radius <= 1.5 ? p.radius : null;
	const tint = typeof p.tint === "number" && p.tint >= 0 && p.tint <= 0.05 ? p.tint : null;
	const logoUrl =
		typeof p.logoUrl === "string" && p.logoUrl.startsWith("https://") ? p.logoUrl : null;
	const name = typeof p.name === "string" ? p.name : null;
	const why = (field: string) => p.reasons?.[field] ?? null;
	const from = (field: string) => SOURCES[p.sources?.[field]?.type ?? ""] ?? null;
	const row = (
		field: string,
		label: string,
		value: string | null,
		extra: Partial<ImportRow> = {},
	): ImportRow => ({
		name: label,
		value,
		swatch: null,
		image: null,
		reason: why(field),
		source: value === null ? null : from(field),
		...extra,
	});
	const https = (link: NavigationLink | null | undefined): NavigationLink | null =>
		link &&
		typeof link.label === "string" &&
		typeof link.url === "string" &&
		link.url.startsWith("https://")
			? { label: link.label, url: link.url }
			: null;
	const links = (found.navigation?.links ?? [])
		.map(https)
		.filter((l): l is NavigationLink => l !== null);
	const action = https(found.navigation?.action);

	const navigation = Object.entries(
		valuesOf({
			look: {} as SettingsDocument["look"],
			words: {} as SettingsDocument["words"],
			header: {} as SettingsDocument["header"],
			navigation: { links: links.slice(0, NAVIGATION_ROWS), action },
			features: {} as Record<FeatureName, boolean>,
			signIn: {} as Record<SignInName, boolean>,
		}),
	).filter(([name]) => name.startsWith("navigation."));
	const fields: Record<string, string> = {
		"look.color": color ?? "",
		"look.darkColor": darkColor ?? "",
		"look.headerColor": headerColor ?? "",
		"look.colorScheme": scheme,
		"look.font": font ?? "",
		"look.radius": radius === null ? "" : String(radius),
		"look.tint": tint === null ? "" : String(tint),
		"look.logoUrl": logoUrl ?? "",
		"words.name": name ?? "",
		"header.style": found.header?.style === "floating" ? "floating" : "bar",
		...Object.fromEntries(navigation),
	};

	// Run by Monopane, the colours, typeface and corners are the stylesheet's.
	if (template) for (const name of THEME_FIELDS) delete fields[name];
	const source =
		template &&
		typeof found.source?.previewUrl === "string" &&
		found.source.previewUrl.startsWith("https://") &&
		typeof found.source.diff === "string"
			? { previewUrl: found.source.previewUrl, diff: found.source.diff }
			: null;
	const ownHeader = ownHeaderPrompt(
		found.url,
		found.site?.framework,
		links,
		action,
		logoUrl,
		template ? sourceUrl : null,
	);

	// The header as the site shows it: a dark site in its dark mode's colour.
	const fill = (scheme === "dark" ? (darkColor ?? color) : color) ?? "#0e6b5c";
	const typeface = found.typeface?.body ?? found.typeface?.heading ?? null;
	const fontLabel = FONTS.find((f) => f.value === font)?.label ?? null;
	return {
		domain: found.domain,
		rows: [
			row(
				"colorScheme",
				"Light or dark",
				scheme === "dark" ? "Always dark" : scheme === "light" ? "Always light" : null,
			),
			row("color", "Main colour", color, { swatch: color }),
			...(darkColor
				? [row("darkColor", "Dark mode colour", darkColor, { swatch: darkColor })]
				: []),
			...(headerColor
				? [row("headerColor", "Header colour", headerColor, { swatch: headerColor })]
				: []),
			row(
				"font",
				"Typeface",
				fontLabel && typeface ? `${fontLabel}, for your ${typeface}` : fontLabel,
			),
			row("radius", "Corners", radius === null ? null : nearest(CORNERS, radius)),
			row("tint", "Greys", tint === null ? null : nearest(TINTS, tint)),
			row("logoUrl", "Logo", logoUrl, { image: logoUrl }),
			row("name", "Name", name),
		].filter((r) => !template || !THEME_ROWS.has(r.name)),
		links,
		action,
		preview: {
			dark: scheme === "dark",
			header: headerColor,
			onHeader: headerColor ? textOn(headerColor) : null,
			color: fill,
			onColor: textOn(fill),
			radius: `${radius ?? 0.5}rem`,
			fontFamily: font
				? (FONT_FAMILIES[font] as string)
				: (FONT_FAMILIES["schibsted-grotesk"] as string),
			logoUrl,
			name: name ?? found.domain,
		},
		fields,
		source,
		ownHeader,
	};
}

/** The look and the name an import's fields hold, as Monopane takes them. */
/**
 * The look and the name an import found, over the academy's own: a value
 * the import did not find (empty) keeps what is set, so Apply never clears
 * a logo, a colour or a name, as the page promises.
 */
function overOwn(found: SettingsDocument, own: { look: Record<string, unknown>; name: unknown }) {
	const look = Object.fromEntries(
		Object.entries(found.look).map(([key, value]) => [key, value ?? own.look[key] ?? null]),
	) as SettingsDocument["look"];
	return { look, name: found.words.name ?? (own.name as string | null) ?? null };
}

function lookFrom(fields: SettingsDocument) {
	return {
		color: fields.look.color,
		darkColor: fields.look.darkColor,
		headerColor: fields.look.headerColor,
		colorScheme: fields.look.colorScheme,
		font: fields.look.font,
		radius: fields.look.radius,
		tint: fields.look.tint,
		logoUrl: fields.look.logoUrl,
		name: fields.words.name,
	};
}

export function settingsPage(context: PageContext): Promise<PageResult<SettingsData>> {
	return signedIn(context, async (api, session) => {
		const { config } = context.locals;
		const template = config.template !== null;
		let typed: Record<string, string> | undefined;
		let errors: Record<string, string> = {};
		let error: string | undefined;
		let done = doneMessage(context);
		let importAddress = workDomain(session.email);
		let edited: Record<string, string> | null = null;

		if (context.request.method === "POST") {
			const form = await context.request.formData();
			const action = text(form, "do");
			try {
				if (action === "import") {
					// A job: it carries on when the person leaves, and the page shows it.
					importAddress = text(form, "address");
					await api.send("POST", "/branding/import", { address: importAddress, background: true });
					return context.redirect(`${SETTINGS_PATH}#import`, 303);
				}
				if (action === "import-edit") {
					// The values found, in the form below, to change before using them.
					const found = documentFrom(form);
					edited = Object.fromEntries(
						Object.entries(valuesOf(found)).filter(([name]) =>
							name.startsWith("look.") && name !== "look.iconUrl"
								? true
								: name === "words.name" ||
									(template && (name === "header.style" || name.startsWith("navigation."))),
						),
					);
					done =
						"The values found are in the form below. Nothing is live yet: change them, then preview or save.";
				} else if (action === "import-apply") {
					const found = documentFrom(form);
					if (template) {
						// Into the draft, over what the person was working on: the preview shows it.
						const now = await api.get<ApiSettings>("/template-settings", {
							preview: "true",
							settingsVersion: SETTINGS_VERSION,
						});
						const merged = overOwn(found, { look: now.look, name: now.words.name });
						const links = found.navigation.links.length > 0 || found.navigation.action;
						const document: SettingsDocument = {
							// The colours, typeface and corners are the academy's stylesheet's.
							look: {
								...merged.look,
								color: null,
								darkColor: null,
								headerColor: null,
								font: null,
								radius: null,
								tint: null,
								iconUrl: now.look.iconUrl,
							},
							words: { ...now.words, name: merged.name },
							header: found.header,
							navigation: links ? found.navigation : now.navigation,
							features: now.features,
							signIn: now.signIn,
						};
						const kept = await api.send<ApiSettings>(
							"PUT",
							"/template-settings?preview=true",
							document,
						);
						const preview = config.previewUrl ?? kept.previewUrl ?? null;
						return go(
							context,
							SETTINGS_PATH,
							preview
								? "Imported into a draft: open the preview to see it, then save it or discard it"
								: "Imported into a draft. The preview address is not ready yet: save it to make it live",
						);
					}
					const own = await api.get<ApiBranding>("/branding");
					const merged = overOwn(found, {
						look: own as unknown as Record<string, unknown>,
						name: own.name,
					});
					await api.send(
						"PUT",
						"/branding",
						lookFrom({ ...found, look: merged.look, words: { ...found.words, name: merged.name } }),
					);
					return go(context, SETTINGS_PATH, "Imported: the site shows it now");
				} else if (action === "discard" && template) {
					await api.send("DELETE", "/template-settings/draft");
					return go(
						context,
						SETTINGS_PATH,
						"Draft discarded: the preview shows what is live again",
					);
				} else if (template) {
					const document = documentFrom(form);
					if (action === "preview") {
						const kept = await api.send<ApiSettings>(
							"PUT",
							"/template-settings?preview=true",
							document,
						);
						const preview = config.previewUrl ?? kept.previewUrl ?? null;
						if (preview) return context.redirect(preview, 303);
						return go(
							context,
							SETTINGS_PATH,
							"Draft kept. The preview address is not ready yet: try Preview again in a minute",
						);
					}
					await api.send("PUT", "/template-settings", document);
					return go(context, SETTINGS_PATH, "Saved: the site shows it now");
				} else {
					// The project's branding: the look and the name, saved at once.
					await api.send("PUT", "/branding", lookFrom(documentFrom(form)));
					return go(context, SETTINGS_PATH, "Saved: the site shows it now");
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				const placed = fieldErrors(failure, FIELD_NAMES);
				errors = placed.errors;
				error = placed.rest;
				// The settings form again as typed; the import's form holds only an address.
				if (action !== "import") {
					typed = Object.fromEntries(FIELD_NAMES.map((name) => [name, text(form, name)]));
					// The header's links as they were sent, empty rows left out, so a
					// refused one's error is on its own row; and every language ticked.
					const sent = valuesOf(documentFrom(form));
					for (const [name, value] of Object.entries(sent)) {
						if (name.startsWith("navigation.")) typed[name] = value;
					}
					typed["words.languages"] = form
						.getAll("words.languages")
						.filter((tag) => typeof tag === "string")
						.join(",");
				}
			}
		}

		const now = await current(api, template);
		const found = now.canChange
			? await newestImport(
					api,
					now.updatedAt,
					template,
					`${config.apiUrl}/projects/${config.projectId}/source/commits`,
				)
			: { domain: null, importing: null, imported: null, importFailed: null };
		const values = typed ?? (edited ? { ...now.values, ...edited } : now.values);
		return {
			template,
			canChange: now.canChange,
			hasDraft: now.hasDraft,
			previewUrl: config.previewUrl ?? now.previewUrl,
			fromSanity: now.fromSanity,
			values,
			errors,
			summary: summaryOf(values, template),
			importAddress:
				context.request.method === "POST" ? importAddress : (found.domain ?? importAddress),
			importing: found.importing,
			imported: found.imported,
			importFailed: found.importFailed,
			updatedOn: now.updatedAt ? longDate(now.updatedAt) : null,
			done,
			error,
			minutesLeft: minutesLeft(session.expires),
			nobodyInvited: values["signIn.access"] === "invited" && (await nobodyInvited(api)),
		};
	});
}

// --- The domain page ------------------------------------------------------------

interface ApiDomain {
	id: string;
	hostname: string;
	status: "pending" | "active";
	dnsRecord: { type: "CNAME"; name: string; value: string };
	problems: string[];
	expiresAt: string | null;
}

export interface DomainRow {
	id: string;
	hostname: string;
	live: boolean;
	/** What to set at the DNS provider, in plain words; null once it is live. */
	record: { type: string; name: string; value: string } | null;
	problems: string[];
	/** "Removed on 3 January 2027 if the record is still not there." */
	expires: string | null;
}

export interface DomainData extends AdminPage {
	/** The academy's address on Monopane, which always works; null when Monopane does not host it. */
	address: string | null;
	canChange: boolean;
	domains: DomainRow[];
	/** The domain Monopane refused to remove because Open Badges name it. */
	removing: DomainRow | null;
	/** How many Open Badges name the domain, when Monopane refused to remove it for that; else null. */
	badgesNamed: number | null;
	values: Record<string, string>;
	errors: Record<string, string>;
}

/**
 * How many valid Open Badges name the domain as their issuer, when Monopane
 * refused to remove it for that (409 `DOMAIN_NAMES_BADGES`, `details.badges`).
 */
export function badgesNamingDomain(failure: AdminRequestFailed): number | null {
	if (failure.code !== "DOMAIN_NAMES_BADGES") return null;
	const badges = (failure.details as { badges?: unknown } | null)?.badges;
	return typeof badges === "number" && badges > 0 ? badges : null;
}

export function domainPage(context: PageContext): Promise<PageResult<DomainData>> {
	return signedIn(context, async (api, session) => {
		let error: string | undefined;
		let errors: Record<string, string> = {};
		let values: Record<string, string> = {};
		let badgesNamed: number | null = null;
		let asking = "";
		if (context.request.method === "POST") {
			const form = await context.request.formData();
			try {
				if (text(form, "do") === "remove-domain") {
					if (text(form, "confirm") !== "yes") {
						throw new AdminRequestFailed(400, "Confirm removing the domain first.");
					}
					// "Remove anyway" (`anyway=yes`) is the second post, after the badges were named.
					await api.send(
						"DELETE",
						`/domains/${encodeURIComponent(text(form, "domainId"))}${text(form, "anyway") === "yes" ? "?confirm=true" : ""}`,
					);
					return go(
						context,
						DOMAIN_PATH,
						"Domain removed: the site no longer answers on it. Its DNS record is yours to remove.",
					);
				}
				const made = await api.send<ApiDomain>("POST", "/domains", {
					hostname: text(form, "hostname"),
				});
				return go(
					context,
					DOMAIN_PATH,
					`${made.hostname} added. Set the record below at your DNS provider.`,
				);
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				values = { hostname: text(form, "hostname") };
				if (text(form, "do") === "remove-domain") {
					badgesNamed = badgesNamingDomain(failure);
					if (badgesNamed === null) error = failure.message;
					else asking = text(form, "domainId");
				} else errors = { hostname: failure.message };
			}
		}

		const project = await projectOf<ApiProject>(api);
		const listed = project.address ? (await api.get<{ data: ApiDomain[] }>("/domains")).data : [];
		const domains: DomainRow[] = listed.map((domain) => ({
			id: domain.id,
			hostname: domain.hostname,
			live: domain.status === "active",
			record: domain.status === "active" ? null : domain.dnsRecord,
			problems: domain.problems,
			expires:
				domain.status === "active" || !domain.expiresAt
					? null
					: `If the record is still not there on ${longDate(domain.expiresAt)}, the domain is removed from the site.`,
		}));
		const canChange = can(project, "project.domains.manage");
		return {
			address: project.address?.url ?? null,
			canChange,
			domains,
			removing: canChange ? (domains.find((domain) => domain.id === asking) ?? null) : null,
			badgesNamed,
			values,
			errors,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/**
 * Whether nobody could get in under `invited` (#1025): no user, no single
 * sign-on connection, and not the organization's sign-in. A read that fails
 * says nothing.
 */
async function nobodyInvited(api: AdminApi): Promise<boolean> {
	try {
		const [people, connections, shared] = await Promise.all([
			api.get<{ data: unknown[] }>("/users", { limit: 1 }),
			api.get<{ data: { status: string }[] }>("/sso/connections"),
			api.get<{ enabled: boolean; connection: { status: string } | null }>("/sso/shared"),
		]);
		// Only an active connection lets anyone in.
		return (
			people.data.length === 0 &&
			!connections.data.some((made) => made.status === "active") &&
			!(shared.enabled && shared.connection?.status === "active")
		);
	} catch {
		return false;
	}
}
