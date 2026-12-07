import type { PageContext, PageResult } from "../pages";
/**
 * The academy's settings: what the Settings pages of the admin area do
 * (/admin/settings, and /admin/settings/domain for its domain).
 *
 * Run by Monopane from a template, the academy is set up here instead of in
 * code: its look, its words, what is on and how people sign in, kept by
 * Monopane as one document (src/lib/settings.ts reads it). "Preview" keeps
 * the form as a draft, which only the preview address shows; "Save" makes it
 * live at once; "Discard draft" drops the draft. Run as your own code, only
 * the look applies here (the project's branding in Monopane, which the site
 * reads on every request); the rest is the code's.
 *
 * Monopane decides who may change what: owners and admins change settings
 * and the domain. Anyone else signed in sees them as text, never as a form
 * they cannot send.
 */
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

export const SETTINGS_PATH = "/admin/settings";
export const DOMAIN_PATH = `${SETTINGS_PATH}/domain`;

/** The tabs of the Settings pages. */
export function settingsTabs(path: string) {
	return [
		{ href: SETTINGS_PATH, label: "Academy", current: path === SETTINGS_PATH },
		{ href: DOMAIN_PATH, label: "Domain", current: path.startsWith(DOMAIN_PATH) },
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
	};
	features: Record<FeatureName, boolean>;
	signIn: Record<SignInName, boolean>;
}

interface ApiSettings extends SettingsDocument {
	isDraft: boolean;
	hasDraft: boolean;
	updatedAt: string | null;
	previewUrl?: string | null;
}

interface ApiBranding {
	color: string | null;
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
	{ name: "paths", label: "Learning paths", hint: "Courses taken one after another, at /paths." },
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

/** The typefaces, by the name Monopane keeps, with the name people know. */
export const FONTS: { value: string; label: string }[] = [
	{ value: "schibsted-grotesk", label: "Schibsted Grotesk" },
	{ value: "inter", label: "Inter" },
	{ value: "dm-sans", label: "DM Sans" },
	{ value: "manrope", label: "Manrope" },
	{ value: "ibm-plex-sans", label: "IBM Plex Sans" },
	{ value: "source-serif-4", label: "Source Serif 4 (serif)" },
	{ value: "lora", label: "Lora (serif)" },
	{ value: "system", label: "Each reader's own system font" },
];

/** Corners, in rem, by how they look. */
export const CORNERS: { value: string; label: string }[] = [
	{ value: "0", label: "Square" },
	{ value: "0.25", label: "Slightly rounded" },
	{ value: "0.5", label: "Rounded" },
	{ value: "1", label: "Very rounded" },
	{ value: "1.5", label: "Round" },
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
		},
		features: Object.fromEntries(
			FEATURES.map((feature) => [feature.name, on(`features.${feature.name}`)]),
		) as Record<FeatureName, boolean>,
		signIn: Object.fromEntries(
			SIGN_IN_METHODS.map((method) => [method.name, on(`signIn.${method.name}`)]),
		) as Record<SignInName, boolean>,
	};
}

/** A document as the form's values, by field name: what the form shows. */
export function valuesOf(document: SettingsDocument): Record<string, string> {
	const values: Record<string, string> = {};
	for (const section of ["look", "words", "features", "signIn"] as const) {
		for (const [name, value] of Object.entries(document[section] ?? {})) {
			values[`${section}.${name}`] =
				typeof value === "boolean" ? (value ? "on" : "") : value === null ? "" : String(value);
		}
	}
	return values;
}

/** What the project's branding holds, as the form's names (the look and the name). */
const BRANDING_FIELDS: Record<string, string> = {
	color: "look.color",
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
		look: { color: null, font: null, radius: null, tint: null, logoUrl: null, iconUrl: null },
		words: { name: null, heading: null, text: null, termsUrl: null, privacyUrl: null },
		features: Object.fromEntries(FEATURES.map((f) => [f.name, false])) as Record<
			FeatureName,
			boolean
		>,
		signIn: { emailLink: true, singleSignOn: true },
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
			{ name: "Main colour", value: shown(values["look.color"] ?? "", "The academy's own") },
			{
				name: "Typeface",
				value: label(FONTS, values["look.font"] ?? "", "The academy's own"),
			},
			{ name: "Corners", value: label(CORNERS, values["look.radius"] ?? "", "The academy's own") },
			{ name: "Greys", value: label(TINTS, values["look.tint"] ?? "", "The academy's own") },
			{ name: "Logo", value: shown(values["look.logoUrl"] ?? "", "None") },
			...(template ? [{ name: "Icon", value: shown(values["look.iconUrl"] ?? "", "None") }] : []),
		],
	};
	const name = { name: "Name", value: shown(values["words.name"] ?? "", "The project's name") };
	if (!template) return [{ ...look, items: [name, ...look.items] }];
	return [
		look,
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
			title: "What is on",
			items: FEATURES.map((feature) => ({
				name: feature.label,
				value: onOff(`features.${feature.name}`),
			})),
		},
		{
			title: "Signing in",
			items: SIGN_IN_METHODS.map((method) => ({
				name: method.label,
				value: onOff(`signIn.${method.name}`),
			})),
		},
	];
}

// --- The settings page --------------------------------------------------------

export interface SettingsData extends AdminPage {
	/** Run by Monopane from a template: every setting is here. Otherwise only the look. */
	template: boolean;
	/** The signed-in person may change them; otherwise they are shown as text. */
	canChange: boolean;
	/** Changes are waiting as a draft; the form shows them. */
	hasDraft: boolean;
	/** Where the draft shows; null until the academy has a preview address. */
	previewUrl: string | null;
	values: Record<string, string>;
	/** What is wrong with each refused value, by field name. */
	errors: Record<string, string>;
	summary: { title: string; items: { name: string; value: string }[] }[];
	/** The domain the suggestion starts from. */
	suggestDomain: string;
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
		updatedAt: branding.updatedAt,
		canChange: can(project, "project.branding.manage"),
	};
}

/** The suggestion for the look from a domain's website, as form values; null when none was found. */
async function suggestion(api: AdminApi, domain: string) {
	const found = await api.send<{
		found: boolean;
		proposal: {
			color: string | null;
			font: string | null;
			radius: number | null;
			tint: number | null;
			logoUrl: string | null;
		} | null;
	}>("POST", "/branding/detect", { domain });
	const p = found.proposal;
	if (!found.found || !p) return null;
	const values: Record<string, string> = {};
	for (const field of ["color", "font", "radius", "tint", "logoUrl"] as const) {
		const value = p[field];
		if (value !== null && value !== undefined) values[`look.${field}`] = String(value);
	}
	return values;
}

export function settingsPage(context: PageContext): Promise<PageResult<SettingsData>> {
	return signedIn(context, async (api, session) => {
		const { config } = context.locals;
		const template = config.template !== null;
		let typed: Record<string, string> | undefined;
		let errors: Record<string, string> = {};
		let error: string | undefined;
		let done = doneMessage(context);
		let suggestDomain = workDomain(session.email);
		let suggested: Record<string, string> | null = null;

		if (context.request.method === "POST") {
			const form = await context.request.formData();
			const action = text(form, "do");
			try {
				if (action === "suggest") {
					suggestDomain = text(form, "domain");
					suggested = await suggestion(api, suggestDomain);
					if (suggested) {
						done = `Suggested from ${suggestDomain}. Nothing is live yet: preview it, change it, or save it.`;
					} else {
						error = `Nothing to suggest was found on ${suggestDomain}. Set the look below instead.`;
					}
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
					return go(context, SETTINGS_PATH, "Saved: the academy shows it now");
				} else {
					// The project's branding: the look and the name, saved at once.
					const { look, words } = documentFrom(form);
					await api.send("PUT", "/branding", {
						color: look.color,
						font: look.font,
						radius: look.radius,
						tint: look.tint,
						logoUrl: look.logoUrl,
						name: words.name,
					});
					return go(context, SETTINGS_PATH, "Saved: the academy shows it now");
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				const placed = fieldErrors(failure, FIELD_NAMES);
				errors = placed.errors;
				error = placed.rest;
				// The settings form again as typed; the suggestion's form holds only a domain.
				if (action !== "suggest") {
					typed = Object.fromEntries(FIELD_NAMES.map((name) => [name, text(form, name)]));
				}
			}
		}

		const now = await current(api, template);
		const values = typed ?? (suggested ? { ...now.values, ...suggested } : now.values);
		return {
			template,
			canChange: now.canChange,
			hasDraft: now.hasDraft,
			previewUrl: config.previewUrl ?? now.previewUrl,
			values,
			errors,
			summary: summaryOf(values, template),
			suggestDomain,
			updatedOn: now.updatedAt ? longDate(now.updatedAt) : null,
			done,
			error,
			minutesLeft: minutesLeft(session.expires),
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
	removeHref: string;
}

export interface DomainData extends AdminPage {
	/** The academy's address on Monopane, which always works; null when Monopane does not host it. */
	address: string | null;
	canChange: boolean;
	domains: DomainRow[];
	/** The domain whose removal is being asked about. */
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
						"Domain removed: the academy no longer answers on it. Its DNS record is yours to remove.",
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
					: `If the record is still not there on ${longDate(domain.expiresAt)}, the domain is removed from the academy.`,
			removeHref: `${DOMAIN_PATH}?remove=${encodeURIComponent(domain.id)}#remove`,
		}));
		const canChange = can(project, "project.domains.manage");
		const asked = asking || context.url.searchParams.get("remove");
		return {
			address: project.address?.url ?? null,
			canChange,
			domains,
			removing: canChange ? (domains.find((domain) => domain.id === asked) ?? null) : null,
			badgesNamed,
			values,
			errors,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
