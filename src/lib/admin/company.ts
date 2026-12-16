/**
 * My company, for a customer's training lead: a person of one of the
 * academy's client companies, given the admin-area role Recipient with their
 * company. They see their own company's people (and those of companies under
 * it), each one's required training, progress and certificates, the
 * training report for the company with its CSV, and remind those overdue.
 *
 * Monopane keeps them to their company: every list it answers holds only
 * their people, and anyone else is not found. These pages show what came
 * back and nothing more.
 */
import type { PageContext, PageResult } from "../pages";
import type { AdminApi, Page } from "./api";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import {
	type ApiAssignment,
	type ApiSummary,
	type ReportData,
	STATE_LABEL,
	reportTotals,
	stateTone,
} from "./training";
import { type WorkUser, nameOf } from "./work";

export const COMPANY_PATH = "/admin/company";
const PAGE_SIZE = 50;

interface ApiUser extends WorkUser {
	company?: string | null;
}
interface ApiReminders {
	sent: number;
	skipped: number;
}

/** Reminds `userIds` of all they have to do, or, without them, everyone overdue. */
async function remind(context: PageContext, api: AdminApi, back: string, userIds?: string[]) {
	const result = await api.send<ApiReminders>(
		"POST",
		"/users/reminders",
		userIds ? { userIds } : {},
	);
	const message =
		result.sent === 0
			? "Nobody was emailed: they were reminded today already, or have nothing to remind of"
			: `Reminded ${result.sent} ${result.sent === 1 ? "person" : "people"}`;
	return go(context, back, message);
}

export interface CompanyData extends AdminPage {
	totals: ReportData["totals"];
	people: {
		id: string;
		name: string;
		email: string | null;
		company: string | null;
		href: string;
	}[];
	moreHref: string | null;
	firstHref: string | null;
	summary: string;
	/** Someone is overdue or expired: Remind is offered. */
	overdue: boolean;
}

export function companyPage(context: PageContext): Promise<PageResult<CompanyData>> {
	return signedIn(context, async (api, session) => {
		const sent = await handle(context, async (form) => {
			if (text(form, "do") === "remind") return remind(context, api, COMPANY_PATH);
			return {};
		});
		if (sent instanceof Response) return sent;
		const cursor = context.url.searchParams.get("after") ?? undefined;
		const [report, page] = await Promise.all([
			api.get<{ summary: ApiSummary[] }>("/compliance", { limit: 1 }),
			api.get<Page<ApiUser>>("/users", { limit: PAGE_SIZE, cursor, sort: "displayName" }),
		]);
		const totals = reportTotals(report.summary);
		return {
			totals,
			people: page.data.map((user) => ({
				id: user.id,
				name: nameOf(user),
				email: user.email,
				company: user.company ?? null,
				href: `${COMPANY_PATH}/${user.id}`,
			})),
			moreHref:
				page.hasMore && page.nextCursor
					? `${COMPANY_PATH}?after=${encodeURIComponent(page.nextCursor)}`
					: null,
			firstHref: cursor ? COMPANY_PATH : null,
			summary: cursor ? "More people" : `The first ${PAGE_SIZE} people, by name`,
			overdue: (totals.find((total) => total.label === "Overdue")?.value ?? 0) > 0,
			done: doneMessage(context),
			error: sent.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

interface ApiEnrollment {
	id: string;
	progress?: { completed: number; total: number };
}
interface ApiCredential {
	id: string;
	courseId: string | null;
	pathId: string | null;
	issuedAt: string;
	expiresAt: string | null;
	revokedAt: string | null;
}

export interface CompanyPersonData extends AdminPage {
	name: string;
	email: string | null;
	company: string | null;
	training: {
		title: string;
		state: string;
		stateLabel: string;
		tone: "neutral" | "success" | "destructive";
		/** "Due 31 December 2026", "Completed on ...", and until when it holds. */
		when: string;
		/** Of a course's activities, once enrolled. */
		progress: { done: number; total: number } | null;
	}[];
	certificates: { title: string; when: string }[];
	/** Something is still to do: Remind is offered. */
	open: boolean;
}

export function companyPersonPage(context: PageContext): Promise<PageResult<CompanyPersonData>> {
	return signedIn(context, async (api, session) => {
		const userId = encodeURIComponent(context.params.userId ?? "");
		const here = `${COMPANY_PATH}/${userId}`;
		const sent = await handle(context, async (form) => {
			if (text(form, "do") === "remind") {
				return remind(context, api, here, [decodeURIComponent(userId)]);
			}
			return {};
		});
		if (sent instanceof Response) return sent;
		const user = await found(context, api.get<ApiUser>(`/users/${userId}`));
		if (user instanceof Response) return user;
		const [assignments, enrollments, credentials] = await Promise.all([
			api.all<ApiAssignment>(`/users/${userId}/assignments`),
			api.all<ApiEnrollment>(`/users/${userId}/enrollments`, { include: "progress" }),
			api.all<ApiCredential>(`/users/${userId}/credentials`),
		]);
		const progressOf = new Map(enrollments.map((e) => [e.id, e.progress]));
		const titleOf = new Map(assignments.map((a) => [a.courseId ?? a.pathId, a.title]));
		const current = assignments.filter((a) => a.state !== "withdrawn");
		return {
			name: nameOf(user),
			email: user.email,
			company: user.company ?? null,
			training: current.map((a) => {
				const progress = a.enrollmentId ? progressOf.get(a.enrollmentId) : undefined;
				const when = a.completedAt
					? `Completed on ${longDate(a.completedAt)}${a.completedOnTime === false ? ", late" : ""}`
					: a.excusedAt
						? `Excused on ${longDate(a.excusedAt)}`
						: `Due ${longDate(a.dueAt)}`;
				return {
					title: a.title ?? "A course that was deleted",
					state: a.state,
					stateLabel: STATE_LABEL[a.state] ?? a.state,
					tone: stateTone(a.state),
					when: a.validUntil ? `${when} · holds until ${longDate(a.validUntil)}` : when,
					progress: progress ? { done: progress.completed, total: progress.total } : null,
				};
			}),
			certificates: credentials
				.filter((c) => !c.revokedAt)
				.map((c) => ({
					title: titleOf.get(c.courseId ?? c.pathId) ?? "A course",
					when: `Issued on ${longDate(c.issuedAt)}${c.expiresAt ? `, ends ${longDate(c.expiresAt)}` : ""}`,
				})),
			open: current.some((a) => ["assigned", "overdue", "expired"].includes(a.state)),
			done: doneMessage(context),
			error: sent.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
