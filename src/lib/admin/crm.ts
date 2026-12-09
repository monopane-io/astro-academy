/**
 * CRM, for the admin area (Setup): the academy's connection to its own
 * HubSpot account, through which Monopane keeps each person's learning on
 * their HubSpot contact and a summary on the contact's company. Connecting
 * sends the admin to HubSpot to approve; HubSpot sends them back here.
 * Monopane decides who may connect, change or disconnect (an owner or admin
 * with a Monopane account); everyone else sees where it stands.
 *
 * Each environment has its own connection: the live site's sends to the
 * company's real HubSpot account, a preview's to a test account, if any.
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
type PersonState = "pending" | "sent" | "not_found" | "no_email" | "failed";

/** Monopane's answer about the CRM connection, in the environment this site reads. */
export interface ApiCrmConnection {
	provider: "hubspot";
	state: ConnectionState;
	stoppedReason: string | null;
	account: { id: string; name: string | null };
	connectedBy: { id: string; name: string | null } | null;
	createdAt: string;
	lastSentAt: string | null;
	settings: { createContacts: boolean; linkCompaniesByDomain: boolean };
	counts: { sent: number; pending: number; notFound: number; noEmail: number; failed: number };
	properties: { contact: string[]; company: string[] };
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
		state: ConnectionState;
		/** "Sending", "Needs reconnecting", "Stopped". */
		stateLabel: string;
		/** What went wrong, in plain words, when it is not sending. */
		problem: string | null;
		account: string;
		connected: string;
		lastSent: string;
		counts: { label: string; value: number; href: string }[];
		createContacts: boolean;
		linkCompaniesByDomain: boolean;
		properties: { contact: string[]; company: string[] };
	} | null;
	canChange: boolean;
	/** CRM connections are not available on this server yet. */
	unavailable: boolean;
	/** The disconnect question is open (`?disconnect`). */
	disconnecting: boolean;
	/** What coming back from HubSpot means, when the admin just did. */
	cameBack: { text: string; ok: boolean } | null;
}

const STATE_LABEL: Record<ConnectionState, string> = {
	active: "Sending",
	needs_reconnect: "Needs reconnecting",
	stopped: "Stopped",
};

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

/** What `crm=` on the address says, after HubSpot sent the admin back. */
export function cameBackNote(crm: string | null): CrmData["cameBack"] {
	if (crm === "connected") {
		return {
			text: "HubSpot is connected. Monopane sends everyone's learning in the next few minutes.",
			ok: true,
		};
	}
	if (crm === "refused") {
		return { text: "HubSpot was not connected: the request was declined in HubSpot.", ok: false };
	}
	if (crm === "failed") {
		return { text: "HubSpot could not be connected. Try again in a moment.", ok: false };
	}
	return null;
}

/**
 * GET shows the connection. POST connects (`do=connect`: on to HubSpot),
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
					const consent = await api.send<{ url: string }>("POST", "/crm-connection/authorize", {
						provider: "hubspot",
						returnUrl: `${context.url.origin}${CRM_PATH}`,
					});
					// On to HubSpot's page: the form is sent by the browser, so it can follow.
					return context.redirect(consent.url, 303);
				}
				if (action === "settings") {
					await api.send("PATCH", "/crm-connection", {
						createContacts: form.get("createContacts") === "yes",
						linkCompaniesByDomain: form.get("linkCompaniesByDomain") === "yes",
					});
					return go(context, CRM_PATH, "Settings saved. They apply from the next send.");
				}
				if (action === "resync") {
					await api.send("POST", "/crm-connection/resync");
					return go(context, CRM_PATH, "Everyone is being sent again. It takes a few minutes.");
				}
				if (action === "disconnect" && text(form, "confirm") === "yes") {
					await api.send("DELETE", "/crm-connection");
					return go(context, CRM_PATH, "HubSpot disconnected. Nothing more is sent to it.");
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				unavailable = failure.code === "CRM_NOT_CONFIGURED";
				error = unavailable ? undefined : failure.message;
			}
		}

		const [connection, may] = await Promise.all([crmConnection(api), permissionsOf(api)]);
		const canChange = may.has("project.crm.manage");
		return {
			connection: connection && {
				state: connection.state,
				stateLabel: STATE_LABEL[connection.state],
				problem:
					connection.state === "active"
						? null
						: (connection.stoppedReason ?? "Monopane stopped sending to HubSpot."),
				account: connection.account.name ?? `HubSpot account ${connection.account.id}`,
				connected: `${longDate(connection.createdAt)}${connection.connectedBy?.name ? `, by ${connection.connectedBy.name}` : ""}`,
				lastSent: connection.lastSentAt ? longDate(connection.lastSentAt) : "Not yet",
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
				createContacts: connection.settings.createContacts,
				linkCompaniesByDomain: connection.settings.linkCompaniesByDomain,
				properties: connection.properties,
			},
			canChange,
			unavailable,
			disconnecting: canChange && connection !== null && context.url.searchParams.has("disconnect"),
			cameBack: error ? null : cameBackNote(context.url.searchParams.get("crm")),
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
