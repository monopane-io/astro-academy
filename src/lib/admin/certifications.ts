/**
 * Learners, Certifications (/admin/certifications): the proof and credits
 * people sent, which count once someone here accepts them; the people who
 * did everything but wait for an approval; and the certifications
 * themselves, each with its page on the site.
 *
 * A decision is a person's, always with a reason the person it is about can
 * read, and Monopane refuses one about the signed-in person themselves. It is
 * made with their own token, never the site's key; a viewer sees no form.
 */
import { awardHref, certificationHref } from "../certifications";
import type { Evidence } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page, usersById } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { plainReference } from "./plain-words";

export const CERTIFICATIONS_PATH = "/admin/certifications";
/** The people waiting for an approval that one page shows. */
const APPROVALS = 20;

interface ApiCertification {
	id: string;
	name: string;
	version: number | null;
}

interface ApiPerson {
	id: string;
	displayName: string | null;
	email: string | null;
	externalId: string;
}

interface ApiHolder {
	awards: { code: string | null }[];
	next: { awaitingReviewers: string[] } | null;
	why: string[];
}

interface Person {
	name: string;
	href: string;
}

export interface CertificationsData extends AdminPage {
	/** What people sent, the longest waiting first. */
	waiting: {
		id: string;
		person: Person;
		what: string;
		date: string;
		note: string | null;
		url: string | null;
	}[];
	moreHref: string | null;
	firstHref: string | null;
	/** One for each approval asked for: a person may wait for two kinds of reviewer. */
	approvals: {
		certificationId: string;
		userId: string;
		person: Person;
		name: string;
		reviewer: string;
		why: string[];
		awardHref: string | null;
	}[];
	/** More people wait than the page shows. */
	moreApprovals: boolean;
	certifications: { name: string; href: string | null; state: string }[];
	/** The evidence or person a refused form was about, and the reason typed in it. */
	typed: Record<string, string>;
}

const required = (form: FormData, name: string, message: string) => {
	const value = text(form, name);
	if (!value) throw new AdminRequestFailed(400, message);
	return encodeURIComponent(value);
};

async function decide(api: AdminApi, form: FormData): Promise<string> {
	const reason = text(form, "reason");
	if (text(form, "do") === "evidence") {
		const action = text(form, "decision");
		const id = required(form, "evidenceId", "Nothing to decide.");
		if (!reason) throw new AdminRequestFailed(400, "Write why: the person can read it.");
		await api.send("POST", `/evidence/${id}/decision`, { action, reason });
		return action === "accept" ? "Accepted. It counts from the day it happened." : "Not accepted.";
	}
	if (text(form, "do") !== "approve") throw new AdminRequestFailed(400, "Nothing to do.");
	const certificationId = required(form, "certificationId", "Nothing to decide.");
	const userId = required(form, "userId", "Nothing to decide.");
	await api.send("POST", `/certifications/${certificationId}/holders/${userId}/decisions`, {
		action: "approve",
		reviewer: text(form, "reviewer"),
		...(reason ? { reason } : {}),
	});
	return "Approved.";
}

export function certificationsPage(context: PageContext): Promise<PageResult<CertificationsData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) =>
			go(context, CERTIFICATIONS_PATH, await decide(api, form)),
		);
		if (result instanceof Response) return result;

		const cursor = context.url.searchParams.get("cursor") ?? undefined;
		const [certifications, evidence] = await Promise.all([
			api.all<ApiCertification>("/certifications"),
			api.get<Page<Evidence & { userId: string }>>("/evidence/waiting", { limit: 20, cursor }),
		]);
		const published = certifications.filter(({ version }) => version !== null);
		// shortcut: one read for each certification; a list across them all once a project has dozens.
		const awaiting = (
			await Promise.all(
				published.map(async ({ id, name }) => {
					const page = await api.get<Page<{ userId: string }>>(`/certifications/${id}/holders`, {
						awaitingApproval: "true",
						limit: APPROVALS + 1,
					});
					return page.data.map(({ userId }) => ({ certificationId: id, name, userId }));
				}),
			)
		).flat();
		const holders = awaiting.slice(0, APPROVALS);
		const [people, details] = await Promise.all([
			usersById<ApiPerson>(
				api,
				[...evidence.data, ...holders].map(({ userId }) => userId),
			),
			Promise.all(
				holders.map(({ certificationId, userId }) =>
					api.get<ApiHolder>(`/certifications/${certificationId}/holders/${userId}`),
				),
			),
		]);
		const personOf = (userId: string): Person => {
			const person = people.get(userId);
			return {
				name: person
					? person.displayName || person.email || plainReference(person.externalId)
					: "Someone no longer here",
				href: `/admin/users/${userId}`,
			};
		};
		return {
			waiting: evidence.data.map((one) => ({
				id: one.id,
				person: personOf(one.userId),
				what:
					one.kind === "credits"
						? `${one.amount} ${one.amount === 1 ? "credit" : "credits"}${one.category ? ` in ${one.category}` : ""}`
						: `Proof: ${one.subject}`,
				date: longDate(one.happenedAt),
				note: one.note,
				url: one.url,
			})),
			firstHref: cursor ? CERTIFICATIONS_PATH : null,
			moreHref: evidence.nextCursor
				? `${CERTIFICATIONS_PATH}?cursor=${encodeURIComponent(evidence.nextCursor)}`
				: null,
			approvals: holders.flatMap(({ certificationId, name, userId }, i) => {
				const { awards = [], next, why = [] } = details[i] ?? {};
				const code = awards[0]?.code;
				return (next?.awaitingReviewers ?? []).map((reviewer) => ({
					certificationId,
					userId,
					person: personOf(userId),
					name,
					reviewer,
					why,
					awardHref: code ? awardHref(code) : null,
				}));
			}),
			moreApprovals: awaiting.length > APPROVALS,
			certifications: certifications.map(({ id, name, version }) => ({
				name,
				href: version === null ? null : certificationHref(id),
				state: version === null ? "Draft" : `Version ${version}`,
			})),
			typed: result.typed ?? {},
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
