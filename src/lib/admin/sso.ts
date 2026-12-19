/**
 * Single sign-on and directory sync: what the Single sign-on pages do
 * (/admin/users/single-sign-on, and /admin/users/single-sign-on/<id> for
 * one connection), beside People.
 *
 * A connection lets the people of one client company sign in to the
 * academy through their company's identity provider, by SAML or OpenID
 * Connect, chosen by their email domain. Its directory sync lets the
 * company's directory add people, take away a leaver's access at once and
 * enrol its groups. Owners and admins change them; Monopane refuses anyone
 * else, and the pages show them nothing to change.
 *
 * Every change is a form post. The two things shown only once (a set-up
 * link for the company's IT administrator, and the secret their directory
 * sends) are made by a post and shown in its answer, never kept here.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { unplainWords } from "./plain-words";

/** A connection, as Monopane describes it. */
export interface ApiSsoConnection {
	id: string;
	name: string;
	kind: "saml" | "oidc";
	status: "draft" | "active" | "off";
	enabled: boolean;
	domains: string[];
	setup: {
		entityId: string | null;
		acsUrl: string | null;
		metadataUrl: string | null;
		redirectUri: string | null;
	};
	saml: {
		metadataUrl: string | null;
		entityId: string | null;
		certificates: number;
		subjectAttribute: string | null;
	} | null;
	oidc: {
		issuer: string | null;
		clientId: string | null;
		clientSecretSet: boolean;
		subjectClaim: string;
	} | null;
	lastSignInAt: string | null;
}

/** The organization's company sign-in, and whether this environment uses it. */
interface ApiSharedSso {
	connection: {
		name: string;
		kind: "saml" | "oidc";
		status: "draft" | "active" | "off";
		domains: string[];
	} | null;
	enabled: boolean;
	lastSignInAt: string | null;
}

interface ApiSetupLink {
	id: string;
	status: "pending" | "used" | "revoked" | "expired";
	expiresAt: string;
	usedAt: string | null;
	revokedAt: string | null;
	createdAt: string;
}

interface ApiDirectory {
	enabled: boolean;
	baseUrl: string | null;
	tokenCreatedAt: string | null;
	previousTokenEndsAt: string | null;
	users: number;
	groups: number;
	lastRequestAt: string | null;
	lastErrorAt: string | null;
	lastError: string | null;
	token?: string;
}

interface ApiGroup {
	groupId: string;
	displayName: string;
	members: number;
	courseIds: string[];
	pathIds: string[];
}

export const PEOPLE_PATH = "/admin/users";
export const SSO_PATH = "/admin/users/single-sign-on";
export const connectionPath = (connectionId: string) => `${SSO_PATH}/${connectionId}`;

/** The People pages' tabs: the people, who helps run the academy, and how a company's people sign in. */
export function peopleTabs(path: string) {
	const admins = path.startsWith(ADMINS_TAB);
	const sso = path.startsWith(SSO_PATH);
	return [
		{ href: PEOPLE_PATH, label: "People", current: !admins && !sso },
		{ href: ADMINS_TAB, label: "Admins", current: admins },
		{ href: SSO_PATH, label: "Single sign-on", current: sso },
	];
}

/** People, Admins: who runs the academy without a Monopane account (admins.ts). */
const ADMINS_TAB = "/admin/users/admins";

export const KIND_LABEL = { saml: "SAML", oidc: "OpenID Connect" } as const;

const STATE = {
	active: { label: "On", variant: "success" },
	draft: { label: "Not set up yet", variant: "neutral" },
	off: { label: "Off", variant: "neutral" },
} as const;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The domains a connection serves, in a sentence. */
function domainsLine(domains: string[]): string {
	return domains.length > 0
		? `For people at ${domains.join(", ")}.`
		: "No email domains yet: add one, and its people sign in here.";
}

const lastSignIn = (c: ApiSsoConnection) =>
	c.lastSignInAt
		? `Last sign-in ${longDate(c.lastSignInAt)}.`
		: "Nobody has signed in through it yet.";

/** "acme.com, acme.co.uk" or "acme.com acme.co.uk", as Monopane takes it. */
export const domainsFrom = (typed: string): string[] =>
	typed
		.split(/[\s,]+/)
		.map((domain) => domain.trim().toLowerCase())
		.filter(Boolean);

/**
 * What the provider's form sends: only what was given or changed, so a form
 * left as it is keeps what is set (the metadata, the client secret).
 */
export function providerChange(
	form: FormData,
	connection: Pick<ApiSsoConnection, "kind" | "saml" | "oidc">,
): Record<string, unknown> {
	if (connection.kind === "saml") {
		const metadataUrl = text(form, "metadataUrl");
		const metadataXml = text(form, "metadataXml");
		const attribute = text(form, "subjectAttribute") || null;
		const metadata = metadataXml
			? { metadataXml }
			: metadataUrl && metadataUrl !== connection.saml?.metadataUrl
				? { metadataUrl }
				: {};
		const sameAttribute = attribute === (connection.saml?.subjectAttribute ?? null);
		if (Object.keys(metadata).length === 0 && sameAttribute) return {};
		return { saml: { ...metadata, subjectAttribute: attribute } };
	}
	const issuer = text(form, "issuer");
	const clientId = text(form, "clientId");
	if (!issuer || !clientId) return {};
	const secret = form.get("clientSecret");
	return {
		oidc: {
			issuer,
			clientId,
			...(typeof secret === "string" && secret ? { clientSecret: secret } : {}),
			// Left empty: the claim every provider sends.
			subjectClaim: text(form, "subjectClaim") || null,
		},
	};
}

/**
 * Why the directory's last change was refused, in plain words where
 * Monopane's own are; otherwise where to look.
 */
export function directoryRefusal(message: string | null): string {
	if (message && unplainWords(message).length === 0) return message;
	return "Their IT administrator can see why in their directory's log.";
}

// --- The list: every connection, and adding one ------------------------------

export interface ConnectionRow {
	name: string;
	href: string;
	state: ApiSsoConnection["status"];
	stateLabel: string;
	stateVariant: "success" | "neutral";
	summary: string;
}

/** The company sign-in of the organization the academy belongs to, set up once for all its academies. */
export interface SharedRow {
	name: string;
	enabled: boolean;
	summary: string;
	stateLabel: string;
	stateVariant: "success" | "neutral";
}

export interface ConnectionsData extends AdminPage {
	connections: ConnectionRow[];
	shared: SharedRow | null;
	canManage: boolean;
	values: Record<string, string>;
}

export function connectionsPage(context: PageContext): Promise<PageResult<ConnectionsData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const turn = text(form, "do");
			if (turn === "shared-on" || turn === "shared-off") {
				await api.send("PUT", "/sso/shared", { enabled: turn === "shared-on" });
				return go(
					context,
					SSO_PATH,
					turn === "shared-on"
						? "Your organization's sign-in is on for this academy."
						: "Your organization's sign-in is off for this academy. Nobody was signed out.",
				);
			}
			const made = await api.send<ApiSsoConnection>("POST", "/sso/connections", {
				name: text(form, "name"),
				kind: text(form, "kind") === "oidc" ? "oidc" : "saml",
				domains: domainsFrom(text(form, "domains")),
			});
			return go(
				context,
				connectionPath(made.id),
				"Connection added. Give their IT administrator what is below, or send them a set-up link.",
			);
		});
		if (result instanceof Response) return result;
		const [list, shared, canManage] = await Promise.all([
			api.get<{ data: ApiSsoConnection[] }>("/sso/connections"),
			api.get<ApiSharedSso>("/sso/shared"),
			mayChange(context, "project.sso.manage"),
		]);
		const org = shared.connection;
		const sharedState = !org ? null : !shared.enabled ? STATE.off : STATE[org.status];
		return {
			shared:
				org && sharedState
					? {
							name: org.name,
							enabled: shared.enabled,
							stateLabel: sharedState.label,
							stateVariant: sharedState.variant,
							summary: [
								KIND_LABEL[org.kind],
								org.domains.length > 0 ? org.domains.join(", ") : "no email domains yet",
								shared.lastSignInAt ? `last sign-in ${longDate(shared.lastSignInAt)}` : null,
							]
								.filter(Boolean)
								.join(" · "),
						}
					: null,
			connections: list.data.map((c) => ({
				name: c.name,
				href: connectionPath(c.id),
				state: c.status,
				stateLabel: STATE[c.status].label,
				stateVariant: STATE[c.status].variant,
				summary: [
					KIND_LABEL[c.kind],
					c.domains.length > 0 ? c.domains.join(", ") : "no email domains yet",
					c.lastSignInAt ? `last sign-in ${longDate(c.lastSignInAt)}` : null,
				]
					.filter(Boolean)
					.join(" · "),
			})),
			canManage,
			values: result.typed ?? { kind: "saml" },
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One connection ------------------------------------------------------------

/** What a post made that is shown this once. */
export type Shown =
	| { kind: "link"; url: string; until: string }
	| { kind: "secret"; value: string; baseUrl: string | null };

export interface SetupLinkRow {
	id: string;
	stateLabel: string;
	stateVariant: "success" | "neutral" | "primary";
	line: string;
	pending: boolean;
}

export interface GroupRow {
	id: string;
	name: string;
	members: string;
	options: { value: string; label: string; checked: boolean }[];
}

export interface ConnectionData extends AdminPage {
	connection: {
		id: string;
		name: string;
		kind: ApiSsoConnection["kind"];
		kindLabel: string;
		state: ApiSsoConnection["status"];
		stateLabel: string;
		stateVariant: "success" | "neutral";
		enabled: boolean;
		domains: string;
		lastSignIn: string;
	};
	canManage: boolean;
	ssoHref: string;
	/** Monopane's side, for the company's IT administrator to copy. */
	setup: { name: string; value: string }[];
	/** Their side, as it is set; null until it is. */
	provider: { name: string; value: string }[] | null;
	shown: Shown | null;
	/** Set-up links made before; null for someone who may not see them. */
	links: SetupLinkRow[] | null;
	directory: {
		on: boolean;
		summary: string;
		facts: { name: string; value: string }[];
		activity: string[];
		refused: string | null;
	};
	groups: GroupRow[];
	/** Something to confirm before it is done, asked for by a link. */
	confirm: "remove" | "directory-off" | null;
	removeHref: string;
	directoryOffHref: string;
	/** The company's page, its people (by the connection's name), and its reports. */
	peopleHref: string;
	reportsHref: string;
	values: Record<string, string>;
}

const LINK_STATE = {
	pending: { label: "Waiting", variant: "primary" },
	used: { label: "Finished", variant: "success" },
	revoked: { label: "Revoked", variant: "neutral" },
	expired: { label: "Ended", variant: "neutral" },
} as const;

function linkLine(link: ApiSetupLink): string {
	if (link.status === "used" && link.usedAt) return `Finished ${longDate(link.usedAt)}`;
	if (link.status === "revoked" && link.revokedAt) return `Revoked ${longDate(link.revokedAt)}`;
	if (link.status === "expired") return `Ended ${longDate(link.expiresAt)}`;
	return `Made ${longDate(link.createdAt)}, works until ${longDate(link.expiresAt)}`;
}

function setupFacts(c: ApiSsoConnection): { name: string; value: string }[] {
	const facts =
		c.kind === "saml"
			? [
					{ name: "Entity ID", value: c.setup.entityId },
					{ name: "ACS URL", value: c.setup.acsUrl },
					{ name: "Metadata URL", value: c.setup.metadataUrl },
				]
			: [{ name: "Redirect URI", value: c.setup.redirectUri }];
	return facts.filter((fact): fact is { name: string; value: string } => Boolean(fact.value));
}

function providerFacts(c: ApiSsoConnection): { name: string; value: string }[] | null {
	if (c.kind === "saml") {
		if (!c.saml?.entityId) return null;
		return [
			{ name: "Identity provider", value: c.saml.entityId },
			{
				name: "Signing certificates",
				value: String(c.saml.certificates),
			},
			{
				name: "Its metadata",
				value: c.saml.metadataUrl ? `Read from ${c.saml.metadataUrl}` : "Pasted in",
			},
		];
	}
	if (!c.oidc?.issuer) return null;
	return [
		{ name: "Issuer", value: c.oidc.issuer },
		{ name: "Client ID", value: c.oidc.clientId ?? "" },
		{
			name: "Client secret",
			value: c.oidc.clientSecretSet ? "Kept, and never shown" : "Not given yet",
		},
	];
}

/** The form's values: what is set, and in a refused form what was typed. */
function storedValues(c: ApiSsoConnection): Record<string, string> {
	return {
		name: c.name,
		domains: c.domains.join(", "),
		metadataUrl: c.saml?.metadataUrl ?? "",
		subjectAttribute: c.saml?.subjectAttribute ?? "",
		issuer: c.oidc?.issuer ?? "",
		clientId: c.oidc?.clientId ?? "",
		subjectClaim: c.oidc?.subjectClaim && c.oidc.subjectClaim !== "sub" ? c.oidc.subjectClaim : "",
	};
}

/** Every group's mapping, as the form gives them: `give:<group>` ticks `course:<id>` and `path:<id>`. */
export function mappingsFrom(form: FormData, groupIds: string[]) {
	return groupIds
		.map((groupId) => {
			const given = form
				.getAll(`give:${groupId}`)
				.filter((v): v is string => typeof v === "string");
			return {
				groupId,
				courseIds: given.filter((v) => v.startsWith("course:")).map((v) => v.slice(7)),
				pathIds: given.filter((v) => v.startsWith("path:")).map((v) => v.slice(5)),
			};
		})
		.filter((group) => group.courseIds.length > 0 || group.pathIds.length > 0);
}

export function connectionPage(context: PageContext): Promise<PageResult<ConnectionData>> {
	return signedIn(context, async (api, session) => {
		const connectionId = context.params.connectionId ?? "";
		const base = `/sso/connections/${connectionId}`;
		const path = connectionPath(connectionId);
		const connection = await found(context, api.get<ApiSsoConnection>(base));
		if (connection instanceof Response) return connection;

		let shown: Shown | null = null;
		let error: string | undefined;
		let typed: Record<string, string> | undefined;
		if (context.request.method === "POST") {
			const form = await context.request.formData();
			try {
				const answer = await act(context, api, form, connection, path);
				if (answer instanceof Response) return answer;
				shown = answer;
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
				typed = Object.fromEntries(
					[...form.entries()].filter(
						(entry): entry is [string, string] =>
							typeof entry[1] === "string" && entry[0] !== "clientSecret",
					),
				);
			}
		}

		const canManage = await mayChange(context, "project.sso.manage");
		const [links, directory] = await Promise.all([
			canManage
				? api.get<{ data: ApiSetupLink[] }>(`${base}/setup-links`).then((list) => list.data)
				: Promise.resolve(null),
			api.get<ApiDirectory>(`${base}/directory`),
		]);
		const [groups, courses, paths] = directory.enabled
			? await Promise.all([
					api.get<{ data: ApiGroup[] }>(`${base}/directory/group-mappings`).then((l) => l.data),
					api.all<{ id: string; title: string }>("/courses"),
					api.all<{ id: string; title: string }>("/paths"),
				])
			: [[], [], []];

		const state = STATE[connection.status];
		const query = context.url.searchParams.get("confirm");
		return {
			connection: {
				id: connection.id,
				name: connection.name,
				kind: connection.kind,
				kindLabel: KIND_LABEL[connection.kind],
				state: connection.status,
				stateLabel: state.label,
				stateVariant: state.variant,
				enabled: connection.enabled,
				domains: domainsLine(connection.domains),
				lastSignIn: lastSignIn(connection),
			},
			canManage,
			ssoHref: SSO_PATH,
			setup: setupFacts(connection),
			provider: providerFacts(connection),
			shown,
			links:
				links?.map((link) => ({
					id: link.id,
					stateLabel: LINK_STATE[link.status].label,
					stateVariant: LINK_STATE[link.status].variant,
					line: linkLine(link),
					pending: link.status === "pending",
				})) ?? null,
			directory: {
				on: directory.enabled,
				summary: directory.enabled
					? `${count(directory.users, "person", "people")} and ${count(directory.groups, "group", "groups")} from their directory. A leaver it turns off loses access at once; its groups give what you choose below.`
					: "Their directory (Okta, Microsoft Entra or any other that speaks SCIM 2.0) adds these people, turns off leavers at once, and enrols its groups in what you choose.",
				facts: directory.enabled
					? [
							...(directory.baseUrl ? [{ name: "SCIM base URL", value: directory.baseUrl }] : []),
							{
								name: "Secret Token",
								value: [
									directory.tokenCreatedAt ? `Made ${longDate(directory.tokenCreatedAt)}` : "Made",
									directory.previousTokenEndsAt
										? `; the one before works until ${longDate(directory.previousTokenEndsAt)}`
										: "",
								].join(""),
							},
						]
					: [],
				activity: directory.enabled
					? [
							directory.lastRequestAt
								? `Their directory last sent a change on ${longDate(directory.lastRequestAt)}.`
								: "Their directory has sent nothing yet.",
						]
					: [],
				refused:
					directory.enabled && directory.lastErrorAt
						? `It last had a change refused on ${longDate(directory.lastErrorAt)}. ${directoryRefusal(directory.lastError)}`
						: null,
			},
			groups: groups.map((group) => {
				const given = new Set([
					...group.courseIds.map((id) => `course:${id}`),
					...group.pathIds.map((id) => `path:${id}`),
				]);
				return {
					id: group.groupId,
					name: group.displayName,
					members: count(group.members, "member", "members"),
					options: [
						...courses.map((c) => ({
							value: `course:${c.id}`,
							label: c.title,
							checked: given.has(`course:${c.id}`),
						})),
						...paths.map((p) => ({
							value: `path:${p.id}`,
							label: `${p.title} (path)`,
							checked: given.has(`path:${p.id}`),
						})),
					],
				};
			}),
			confirm:
				canManage && (query === "remove" || query === "directory-off") && !shown ? query : null,
			removeHref: `${path}?confirm=remove#confirm`,
			directoryOffHref: `${path}?confirm=directory-off#confirm`,
			peopleHref: `/admin/users?company=${encodeURIComponent(connection.name)}`,
			reportsHref: `/admin/reports?company=${encodeURIComponent(connection.name)}`,
			values: { ...storedValues(connection), ...typed },
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Carry out one form of a connection's page: a redirect, or what to show once. */
async function act(
	context: PageContext,
	api: AdminApi,
	form: FormData,
	connection: ApiSsoConnection,
	path: string,
): Promise<Response | Shown> {
	const base = `/sso/connections/${connection.id}`;
	switch (text(form, "do")) {
		case "save-provider": {
			const change = providerChange(form, connection);
			if (Object.keys(change).length > 0) await api.send("PATCH", base, change);
			return go(context, path, "Their identity provider is saved", "provider");
		}
		case "save-company":
			await api.send("PATCH", base, {
				name: text(form, "name"),
				domains: domainsFrom(text(form, "domains")),
			});
			return go(context, path, "Company and domains saved", "company");
		case "turn-off":
			await api.send("PATCH", base, { enabled: false });
			return go(
				context,
				path,
				"Turned off: its people sign in the academy's own way until it is on",
			);
		case "turn-on":
			await api.send("PATCH", base, { enabled: true });
			return go(context, path, "Turned on");
		case "remove-connection":
			await api.send("DELETE", base);
			return go(
				context,
				SSO_PATH,
				"Connection removed: its people sign in the academy's own way again. The people it added stay.",
			);
		case "make-setup-link": {
			const made = await api.send<{ url: string; expiresAt: string }>(
				"POST",
				`${base}/setup-links`,
				{},
			);
			return { kind: "link", url: made.url, until: longDate(made.expiresAt) };
		}
		case "revoke-setup-link":
			await api.send("DELETE", `${base}/setup-links/${encodeURIComponent(text(form, "linkId"))}`);
			return go(context, path, "Set-up link revoked: it no longer opens", "setup-link");
		case "directory-on": {
			const made = await api.send<ApiDirectory>("POST", `${base}/directory`, {});
			return { kind: "secret", value: made.token ?? "", baseUrl: made.baseUrl };
		}
		case "directory-new-secret": {
			const made = await api.send<ApiDirectory>("POST", `${base}/directory/rotate`, {
				overlapHours: 24,
			});
			return { kind: "secret", value: made.token ?? "", baseUrl: made.baseUrl };
		}
		case "directory-off":
			await api.send("DELETE", `${base}/directory`);
			return go(
				context,
				path,
				"Directory sync is off. The people it added, and their enrolments, stay as they are.",
				"directory",
			);
		case "map-groups": {
			const groupIds = form.getAll("group").filter((v): v is string => typeof v === "string");
			await api.send("PUT", `${base}/directory/group-mappings`, mappingsFrom(form, groupIds));
			return go(context, path, "Saved what each group gives", "groups");
		}
		default:
			return go(context, path, "Nothing was changed");
	}
}
