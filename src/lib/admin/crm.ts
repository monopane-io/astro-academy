/**
 * CRM, for the admin area (Setup): the academy's connection to its own
 * HubSpot account or Salesforce org, through which Monopane keeps each
 * person's learning on their contact (in Salesforce, their Contact or Lead,
 * and a record per enrolment) and a summary on the contact's company.
 * Connecting sends the admin to the CRM to approve; it sends them back here.
 * In Salesforce an administrator connects, as a production org or a sandbox.
 * Monopane decides who may connect, change or disconnect (an owner or admin
 * with a Monopane account); everyone else sees where it stands.
 *
 * Each environment has its own connection: the live site's sends to the
 * company's real CRM, a preview's to a test account or sandbox, if any.
 *
 * With Salesforce, people can also come in: every Contact whose field (or
 * whose Account's) has a value becomes a person of the academy, with their
 * company and the top company of its group, job title, department and up
 * to three more fields of the admin's choosing.
 *
 * An organization with several academies may connect one HubSpot account or
 * Salesforce org for them all, in Monopane's console. An environment with no connection of its
 * own may use it, with settings and people of its own; what it writes then
 * names the academy.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	longDate,
	minutesLeft,
	permissionsOf,
	signedIn,
	text,
} from "./pages";

export const CRM_PATH = "/admin/crm";

type ConnectionState = "active" | "needs_reconnect" | "stopped";
type Provider = "hubspot" | "salesforce";

/** Each CRM's name, as people know it. */
export const CRM_NAME: Record<Provider, string> = { hubspot: "HubSpot", salesforce: "Salesforce" };
type PersonState = "pending" | "sent" | "not_found" | "no_email" | "failed";

/**
 * Which Salesforce Contacts come in as people: those of a Contact list view,
 * or those whose field (the Contact's or its Account's) has a value.
 */
interface Inbound {
	enabled: boolean;
	/** A Contact list view, in place of the field and value. Older Monopanes leave it out. */
	listView?: string;
	object?: "Contact" | "Account";
	field?: string;
	value?: string;
	/** Up to three more fields, kept in each person's data under `as`. Older Monopanes leave it out. */
	fields?: InboundField[];
}

interface InboundField {
	object: "Contact" | "Account";
	field: string;
	as: string;
}

/** How many more fields people in from Salesforce can bring. */
const INBOUND_FIELDS = 3;

/** Monopane's answer about the CRM connection, in the environment this site reads. */
export interface ApiCrmConnection {
	provider: Provider;
	/** It is the organization's, shared by its academies. Older Monopanes leave it out. */
	organization?: boolean;
	state: ConnectionState;
	stoppedReason: string | null;
	account: { id: string; name: string | null };
	connectedBy: { id: string; name: string | null } | null;
	sandbox: boolean;
	createdAt: string;
	/** Null until the first run. */
	lastRunAt: string | null;
	lastSentAt: string | null;
	settings: {
		createContacts: boolean;
		linkCompaniesByDomain: boolean;
		/** Salesforce: people in from its Contacts. Older Monopanes leave it out. */
		inbound?: Inbound | null;
	};
	counts: {
		sent: number;
		pending: number;
		notFound: number;
		noEmail: number;
		failed: number;
		/** People waiting to be sent or sent again. Older Monopanes leave it out. */
		due?: number;
		several: number;
	};
	properties: { contact: string[]; company: string[] };
	/** HubSpot, an organization's connection: this academy's own property group. Older Monopanes leave it out. */
	group?: string | null;
}

interface ApiCrmPerson {
	userId: string;
	displayName: string | null;
	email: string | null;
	state: PersonState;
	reason: string | null;
	recordUrl: string | null;
	sentAt: string | null;
}

export interface CrmData extends AdminPage {
	/** Null when the academy has no CRM connected. */
	connection: {
		provider: Provider;
		/** "HubSpot", "Salesforce". */
		name: string;
		state: ConnectionState;
		/** "Sending", "Up to date", "Nobody to send", "Needs reconnecting". */
		stateLabel: string;
		/** What an active connection's label means and what happens next, when it needs saying. */
		note: string | null;
		/** A Salesforce sandbox: reconnecting asks for the same kind of org. */
		sandbox: boolean;
		/** The organization's connection: connected again in Monopane's console, not here. */
		organization: boolean;
		/** What went wrong, in plain words, when it is not sending. */
		problem: string | null;
		account: string;
		connected: string;
		lastSent: string;
		counts: { label: string; value: number; href: string }[];
		/** People sent whose address is on several records (Salesforce). */
		several: number;
		createContacts: boolean;
		linkCompaniesByDomain: boolean;
		inbound: Inbound | null;
		/** Salesforce: the org's Contact list views, to choose who comes in from. */
		listViews: { id: string; label: string }[];
		properties: { contact: string[]; company: string[] };
		group: string | null;
	} | null;
	canChange: boolean;
	/** The CRM the organization connected for its academies, to use when none is connected here. */
	shared: { name: string; account: string; sandbox: boolean } | null;
	/** CRM connections are not available on this server yet. */
	unavailable: boolean;
	/** The disconnect question is open (`?disconnect`). */
	disconnecting: boolean;
	/** What coming back from the CRM means, when the admin just did. */
	cameBack: { text: string; ok: boolean } | null;
}

/** Where the connection stands, in plain words: an active one by what it has to do. */
function standing(
	{ state, stoppedReason, lastRunAt, lastSentAt, counts, settings }: ApiCrmConnection,
	name: string,
): { stateLabel: string; note: string | null; lastSent: string } {
	const sentOn = (never: string) => (lastSentAt ? longDate(lastSentAt) : never);
	const lastSent = sentOn("Not yet");
	if (state === "needs_reconnect")
		return { stateLabel: "Needs reconnecting", note: null, lastSent };
	if (state === "stopped") return { stateLabel: "Stopped", note: null, lastSent };
	// Salesforce's daily allowance is used up: the page shows the reason above.
	if (stoppedReason) return { stateLabel: "Waiting", note: null, lastSent };
	if (!lastRunAt) {
		return {
			stateLabel: "Starting",
			note: "The first send starts within a few minutes.",
			lastSent,
		};
	}
	if ((counts.due ?? counts.pending) > 0) return { stateLabel: "Sending", note: null, lastSent };
	if (counts.sent + counts.notFound + counts.noEmail + counts.failed === 0) {
		return {
			stateLabel: "Nobody to send",
			note: `The connection to ${name} works, but the academy has no people yet. They are sent by themselves, within minutes of joining.`,
			lastSent: sentOn("Nobody so far"),
		};
	}
	if (counts.failed > 0) {
		return {
			stateLabel: "Some not updated",
			note: `${name} did not take everyone's learning. "Not updated" below lists who, and why.`,
			lastSent,
		};
	}
	if (counts.sent === 0) {
		return {
			stateLabel: "Nobody matched",
			note: `Nobody was matched to a contact in ${name}. The counts below say why.${
				counts.notFound > 0 && !settings.createContacts
					? ' To have them added, an owner or admin turns on "Add people who are not in your CRM" in the settings below.'
					: ""
			}`,
			lastSent: sentOn("Nobody so far"),
		};
	}
	return { stateLabel: "Up to date", note: null, lastSent };
}

/** The people on the list of each count, by their state. */
export const PEOPLE_STATES: { state: PersonState; label: string }[] = [
	{ state: "sent", label: "Matched to a contact" },
	{ state: "not_found", label: "Not in your CRM" },
	{ state: "no_email", label: "Without an email address" },
	{ state: "failed", label: "Not updated" },
	{ state: "pending", label: "Not sent yet" },
];

/** The connection, or null when there is none (404). */
export async function crmConnection(api: AdminApi): Promise<ApiCrmConnection | null> {
	try {
		return await api.get<ApiCrmConnection>("/crm-connection");
	} catch (failure) {
		if (failure instanceof AdminRequestFailed && failure.status === 404) return null;
		throw failure;
	}
}

/** Why Monopane could not connect, by the `reason` the CRM's way back gives. */
const FAILED: Record<string, string> = {
	not_approved:
		"Monopane's app is not approved for you in the CRM. In Salesforce, a Salesforce administrator connects it, or installs the app for you first (Setup, Connected Apps OAuth Usage).",
	api_disabled:
		"This Salesforce org's edition does not let apps like Monopane connect to it: Enterprise, Unlimited, Developer and Performance editions do, Professional only with an add-on from Salesforce.",
	permission:
		"Connecting needs the permission to customize the Salesforce org (Customize Application): Monopane adds its fields there. Ask a Salesforce administrator to connect.",
	in_use:
		"This CRM account is connected to another academy or environment on Monopane, or to your organization (which this academy can use instead). Disconnect it there first: what Monopane writes there would overwrite the other's.",
	organization:
		"This academy uses your organization's CRM connection. Disconnect it here first to connect an account of its own.",
};

/** What `crm=` (and `reason=`) on the address say, after the CRM sent the admin back. */
export function cameBackNote(
	crm: string | null,
	reason: string | null,
	name = "The CRM",
): CrmData["cameBack"] {
	if (crm === "connected") {
		return {
			text: `${name} is connected. Monopane sends everyone's learning in the next few minutes.`,
			ok: true,
		};
	}
	if (crm === "refused") {
		return { text: "The CRM was not connected: the request was declined there.", ok: false };
	}
	if (crm === "failed") {
		return {
			text: FAILED[reason ?? ""] ?? "The CRM could not be connected. Try again in a moment.",
			ok: false,
		};
	}
	return null;
}

/**
 * GET shows the connection. POST connects (`do=connect`, with `provider` and,
 * for Salesforce, `environment`: on to the CRM),
 * saves the settings (`do=settings`), sends everyone again (`do=resync`) or
 * disconnects (`do=disconnect`, `confirm=yes`), and comes back here.
 */
export function crmPage(context: PageContext): Promise<PageResult<CrmData>> {
	return signedIn(context, async (api, session) => {
		let error: string | undefined;
		let unavailable = false;
		if (context.request.method === "POST") {
			const form = await context.request.formData();
			try {
				const action = text(form, "do");
				if (action === "connect") {
					const provider = text(form, "provider") === "salesforce" ? "salesforce" : "hubspot";
					const consent = await api.send<{ url: string }>("POST", "/crm-connection/authorize", {
						provider,
						...(provider === "salesforce"
							? { environment: text(form, "environment") === "sandbox" ? "sandbox" : "production" }
							: {}),
						returnUrl: `${context.url.origin}${CRM_PATH}`,
					});
					// On to the CRM's page: the form is sent by the browser, so it can follow.
					return context.redirect(consent.url, 303);
				}
				if (action === "settings") {
					const salesforce = text(form, "provider") === "salesforce";
					const enabled = form.get("inboundEnabled") === "yes";
					const listView = text(form, "inboundListView");
					const field = text(form, "inboundField");
					const fields: InboundField[] = [];
					for (let n = 1; n <= INBOUND_FIELDS; n++) {
						const name = text(form, `extraField${n}`);
						if (!name) continue;
						fields.push({
							object: text(form, `extraObject${n}`) === "Contact" ? "Contact" : "Account",
							field: name,
							as: text(form, `extraAs${n}`),
						});
					}
					await api.send("PATCH", "/crm-connection", {
						createContacts: form.get("createContacts") === "yes",
						// Offered for HubSpot only: Salesforce's Accounts keep no domain.
						...(salesforce
							? {
									// People in from Salesforce: kept while off, so it can be turned on again.
									inbound: listView
										? { enabled, listView, fields }
										: enabled || field
											? {
													enabled,
													object: text(form, "inboundObject") === "Contact" ? "Contact" : "Account",
													field,
													value: text(form, "inboundValue"),
													fields,
												}
											: null,
								}
							: { linkCompaniesByDomain: form.get("linkCompaniesByDomain") === "yes" }),
					});
					return go(context, CRM_PATH, "Settings saved. They apply from the next send.");
				}
				if (action === "use-shared") {
					await api.send("POST", "/crm-connection/shared");
					return go(
						context,
						CRM_PATH,
						"Your organization's CRM is in use here. The first send starts within a few minutes.",
					);
				}
				if (action === "resync") {
					await api.send("POST", "/crm-connection/resync");
					return go(context, CRM_PATH, "Everyone is being sent again. It takes a few minutes.");
				}
				if (action === "disconnect" && text(form, "confirm") === "yes") {
					await api.send("DELETE", "/crm-connection");
					return go(context, CRM_PATH, "The CRM is disconnected. Nothing more is sent to it.");
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				unavailable = failure.code === "CRM_NOT_CONFIGURED";
				error = unavailable ? undefined : failure.message;
			}
		}

		const [connection, may] = await Promise.all([crmConnection(api), permissionsOf(api)]);
		const canChange = may.has("project.crm.manage");
		// The list views to choose from: none when Salesforce cannot be asked, or Monopane is older.
		const listViews =
			canChange && connection?.provider === "salesforce"
				? await api
						.get<{ data: { id: string; label: string }[] }>("/crm-connection/list-views")
						.then((answer) => answer.data)
						.catch((failure) => {
							if (failure instanceof AdminRequestFailed) return [];
							throw failure;
						})
				: [];
		// The organization's, offered while nothing is connected here: none when it has none, or Monopane is older.
		const shared =
			canChange && !connection
				? await api
						.get<{
							provider?: Provider;
							account: { id: string; name: string | null };
							sandbox: boolean;
						}>("/crm-connection/shared")
						.catch((failure) => {
							if (failure instanceof AdminRequestFailed) return null;
							throw failure;
						})
				: null;
		const name = connection ? CRM_NAME[connection.provider] : undefined;
		return {
			connection: connection && {
				provider: connection.provider,
				name: CRM_NAME[connection.provider],
				state: connection.state,
				...standing(connection, CRM_NAME[connection.provider]),
				sandbox: connection.sandbox,
				organization: connection.organization ?? false,
				// An active connection with a reason waits for the next day (Salesforce's daily allowance).
				problem:
					connection.state === "active"
						? connection.stoppedReason
						: (connection.stoppedReason ?? `Monopane stopped sending to ${name}.`),
				account: connection.account.name ?? `${name} account ${connection.account.id}`,
				connected: `${longDate(connection.createdAt)}${connection.connectedBy?.name ? `, by ${connection.connectedBy.name}` : ""}`,
				counts: PEOPLE_STATES.map(({ state, label }) => ({
					label,
					value: {
						sent: connection.counts.sent,
						not_found: connection.counts.notFound,
						no_email: connection.counts.noEmail,
						failed: connection.counts.failed,
						pending: connection.counts.pending,
					}[state],
					href: `${CRM_PATH}/people?state=${state}`,
				})),
				several: connection.counts.several ?? 0,
				createContacts: connection.settings.createContacts,
				linkCompaniesByDomain: connection.settings.linkCompaniesByDomain,
				inbound: connection.settings.inbound ?? null,
				listViews,
				properties: connection.properties,
				group: connection.group ?? null,
			},
			canChange,
			// An older Monopane shares only Salesforce, and names no provider.
			shared: shared && {
				name: CRM_NAME[shared.provider ?? "salesforce"],
				account:
					shared.account.name ??
					`${CRM_NAME[shared.provider ?? "salesforce"]} account ${shared.account.id}`,
				sandbox: shared.sandbox,
			},
			unavailable,
			disconnecting: canChange && connection !== null && context.url.searchParams.has("disconnect"),
			cameBack: error
				? null
				: cameBackNote(
						context.url.searchParams.get("crm"),
						context.url.searchParams.get("reason"),
						name,
					),
			done: error ? undefined : doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export interface CrmPeopleData extends AdminPage {
	title: string;
	state: PersonState;
	people: {
		name: string;
		email: string;
		href: string;
		reason: string | null;
		recordUrl: string | null;
	}[];
	summary: string;
	firstHref: string | null;
	nextHref: string | null;
}

/** The people in one state, a page at a time. */
export function crmPeoplePage(context: PageContext): Promise<PageResult<CrmPeopleData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams.get("state");
		const known = PEOPLE_STATES.find((s) => s.state === asked) ?? {
			state: "sent" as const,
			label: "Matched to a contact",
		};
		const after = context.url.searchParams.get("after") ?? undefined;
		const page = await api
			.get<{ data: ApiCrmPerson[]; nextCursor: string | null }>("/crm-connection/people", {
				state: known.state,
				cursor: after,
				limit: 50,
			})
			.catch((failure) => {
				// Disconnected since the link was made: the CRM page says so.
				if (failure instanceof AdminRequestFailed && failure.status === 404) return null;
				throw failure;
			});
		if (!page) return context.redirect(CRM_PATH);
		const here = (cursor?: string) =>
			`${CRM_PATH}/people?state=${known.state}${cursor ? `&after=${encodeURIComponent(cursor)}` : ""}`;
		return {
			title: known.label,
			state: known.state,
			people: page.data.map((person) => ({
				name: person.displayName ?? person.email ?? "Someone without a name",
				email: person.email ?? "Not given",
				href: `/admin/users/${person.userId}`,
				reason: person.reason,
				recordUrl: person.recordUrl,
			})),
			summary: after ? "More people" : `The first ${Math.min(page.data.length, 50)}`,
			firstHref: after ? here() : null,
			nextHref: page.nextCursor ? here(page.nextCursor) : null,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
