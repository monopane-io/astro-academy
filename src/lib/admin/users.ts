/**
 * The people who use the academy, and how each is doing, for the admin area:
 * the list with its search, filters and order, and one person's page. What
 * changes a person (adding, enrolling, dropping, deactivating, inviting) is
 * in people.ts; a person's page also gives back their attempts at a quiz
 * that limits them. A button that changes something shows only to someone
 * Monopane lets change it (not a viewer).
 */
import type { MyPoints } from "../monopane";
import { type PageContext, type PageResult, pointsLine } from "../pages";
import type { ApiAdminRole } from "./admins";
import { type AdminApi, AdminRequestFailed, type Page } from "./api";
import { personHandIns } from "./grading";
import { personSessions } from "./live-sessions";
import {
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	permissionsOf,
	signedIn,
	text,
} from "./pages";
import { addedWhenTheySignIn, canAddAhead, canInvite, enrollable, personAction } from "./people";
import { plainReference } from "./plain-words";
import { connectionPath } from "./sso";
import { type ApiAssignment, STATE_LABEL } from "./training";
import { type WorkFacts, type WorkUser, managerNamed, nameOf, workFacts, workValues } from "./work";

interface ApiUser extends WorkUser {
	/** When they were deactivated; null while active. Older Monopanes leave it out. */
	deactivatedAt?: string | null;
	createdAt: string;
}
interface ApiPathEnrollment {
	id: string;
	pathId: string;
	status: "active" | "completed" | "dropped";
	enrolledAt: string;
	completedAt: string | null;
}
interface ApiEnrollment {
	id: string;
	courseId: string;
	status: "active" | "completed" | "dropped";
	enrolledAt: string;
	completedAt: string | null;
	/** A completion brought from another learning system; older Monopanes leave it out. */
	imported?: { certificateNumber: string | null } | null;
	/** What it completed before it was started over, oldest first; older Monopanes leave it out. */
	earlierCompletions?: {
		completedAt: string | null;
		imported: { certificateNumber: string | null } | null;
	}[];
	/** Present when asked for with include=progress. */
	progress?: { completed: number; total: number };
}
interface ApiProgress {
	enrollmentId: string;
	activityId: string;
	status: "not_started" | "in_progress" | "attempted" | "completed";
	completedAt: string | null;
}
interface ApiCourse {
	id: string;
	title: string;
}
interface ApiSubmission {
	enrollmentId: string;
	activityId: string;
	passed: boolean;
	/** When the quiz's attempts were given back; null while it counts. Older Monopanes leave it out. */
	attemptsResetAt?: string | null;
	createdAt: string;
}
interface ApiActivity {
	id: string;
	title: string;
	type: string;
	config: Record<string, unknown>;
}

const dateAndTime = (iso: string) =>
	`${new Date(iso).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })} UTC`;

/** How many users one page of the list shows. */
const PAGE_SIZE = 50;

export interface UserRow {
	id: string;
	name: string;
	email: string | null;
	joinedOn: string;
	href: string;
	/** They can no longer sign in. */
	deactivated: boolean;
}

export interface UsersData {
	users: UserRow[];
	/** The next page of the list, or null on the last. */
	moreHref: string | null;
	/** The first page, in the same search and order; null when on it. */
	firstHref: string | null;
	/** What was searched for; empty when nothing was. */
	search: string;
	/** The course and the enrolment state the list is narrowed to; empty for none. */
	course: string;
	status: string;
	/** The department and location the list is narrowed to, as typed; empty for none. */
	department: string;
	location: string;
	/** The departments and locations the academy's people have, for the filters to offer. */
	values: { department: string[]; location: string[] };
	/** Narrowed to whoever reports to this person: their name and how to see everyone again. */
	team: { name: string; clearHref: string } | null;
	/** Narrowed to a client company's people: its page, with its reports, sign-in and admins. */
	company: CompanyLinks | null;
	/** Narrowed to the people a dispatch made: its name and how to see everyone again. */
	dispatch: { name: string; clearHref: string } | null;
	/** The courses to narrow the list to. */
	courses: { value: string; label: string }[];
	/** The order, carried through the filter form. */
	keep: Record<string, string>;
	/** The list without the search or filters; null when none is in use. */
	clearHref: string | null;
	/** A search or a filter is in use. */
	narrowed: boolean;
	/** Which column the list is ordered by, which way, and the link that orders by each. */
	sort: {
		name: { href: string; sorted?: "ascending" | "descending" };
		joined: { href: string; sorted?: "ascending" | "descending" };
	};
	/** A line under the table: "The newest 50", "12 found". */
	summary: string;
	/** People can be added and uploaded here by this person. */
	canAdd: boolean;
	/** This person may change people's details (from a file, on their pages). */
	canUpdate: boolean;
	/** Why people are added when they first sign in, where they cannot be added here. */
	addedLater: string | null;
	done?: string;
	minutesLeft: number;
}

const SORTS = ["-createdAt", "createdAt", "displayName", "-displayName"] as const;
type Sort = (typeof SORTS)[number];

/** What narrows the users list: a search, a course, an enrolment state, work details. */
interface Narrowing {
	search: string;
	course: string;
	status: string;
	department?: string;
	location?: string;
	manager?: string;
	/** A client company: the people whose company or parent company has this name. */
	company?: string;
	/** A dispatch: the people its LMS sent. */
	dispatch?: string;
}

/** The enrolment states a list can be narrowed to, as the API names them. */
export const ENROLLMENT_STATES = [
	{ value: "active", label: "In progress" },
	{ value: "completed", label: "Completed" },
	{ value: "dropped", label: "Dropped" },
];
const STATUS_LABELS = {
	active: "In progress",
	completed: "Completed",
	dropped: "Dropped",
} as const;
/** Where an imported completion comes from, with its certificate's number. */
const inOldSystem = ({ certificateNumber }: { certificateNumber: string | null }) =>
	` in your old system${certificateNumber ? `, certificate ${certificateNumber}` : ""}`;

const stateLabel = (status: keyof typeof STATUS_LABELS) => STATUS_LABELS[status] ?? "In progress";

/** A client company's page (its people) and what reaches it: its reports, its sign-in, its admins. */
export interface CompanyLinks {
	name: string;
	/** The people list without the company. */
	clearHref: string;
	reportsHref: string;
	/** Its single sign-on connection, the one of the same name; null without one or for someone who may not see them. */
	signInHref: string | null;
	/** The Recipients given this company: its training leads. */
	admins: { name: string; href: string }[];
}

/** What a company's page links to, read as far as this person may: its sign-in and its admins. */
async function companyLinks(api: AdminApi, name: string): Promise<Omit<CompanyLinks, "clearHref">> {
	const may = await permissionsOf(api);
	// As Monopane's company filter matches: the exact name, the case of A to Z ignored.
	const folded = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
	const same = (other: string | null | undefined) =>
		other !== null && other !== undefined && folded(other.trim()) === folded(name);
	const [connections, roles] = await Promise.all([
		may.has("project.sso.read")
			? api.get<Page<{ id: string; name: string }>>("/sso/connections").then((list) => list.data)
			: [],
		may.has("project.admin_roles.read")
			? api.get<Page<ApiAdminRole>>("/admin-roles").then((list) => list.data)
			: [],
	]);
	const connection = connections.find((known) => same(known.name));
	return {
		name,
		reportsHref: `/admin/reports?company=${encodeURIComponent(name)}`,
		signInHref: connection ? connectionPath(connection.id) : null,
		admins: roles
			.filter((role) => same(role.company) && !role.deactivated)
			.map((role) => ({
				name: role.displayName || role.email || "A person with no name",
				href: `/admin/users/${role.userId}`,
			})),
	};
}

/** The address of the users page for a search, filters, an order and a place in the list. */
function usersHref(narrowing: Narrowing, sort: Sort, after?: string): string {
	const params = new URLSearchParams();
	if (narrowing.search) params.set("q", narrowing.search);
	if (narrowing.course) params.set("course", narrowing.course);
	if (narrowing.status) params.set("status", narrowing.status);
	if (narrowing.department) params.set("department", narrowing.department);
	if (narrowing.location) params.set("location", narrowing.location);
	if (narrowing.manager) params.set("manager", narrowing.manager);
	if (narrowing.company) params.set("company", narrowing.company);
	if (narrowing.dispatch) params.set("dispatch", narrowing.dispatch);
	if (sort !== "-createdAt") params.set("sort", sort);
	if (after) params.set("after", after);
	const query = params.toString();
	return query ? `/admin/users?${query}` : "/admin/users";
}

export function usersPage(context: PageContext): Promise<PageResult<UsersData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const cursor = asked.get("after") ?? undefined;
		const search = (asked.get("q") ?? "").trim().slice(0, 200);
		const sort = SORTS.find((known) => known === asked.get("sort")) ?? "-createdAt";
		const askedCourse = asked.get("course") ?? "";
		const askedStatus = asked.get("status") ?? "";
		const status = ENROLLMENT_STATES.some((known) => known.value === askedStatus)
			? askedStatus
			: "";
		const department = (asked.get("department") ?? "").trim().slice(0, 200);
		const location = (asked.get("location") ?? "").trim().slice(0, 200);
		const askedManager = (asked.get("manager") ?? "").trim().slice(0, 100);
		const askedCompany = (asked.get("company") ?? "").trim().slice(0, 200);
		const askedDispatch = (asked.get("dispatch") ?? "").trim().slice(0, 100);
		const read = (narrowing: Narrowing) =>
			api.get<Page<ApiUser>>("/users", {
				limit: PAGE_SIZE,
				cursor,
				q: narrowing.search || undefined,
				courseId: narrowing.course || undefined,
				enrollmentStatus: narrowing.status || undefined,
				department: narrowing.department || undefined,
				location: narrowing.location || undefined,
				managerId: narrowing.manager || undefined,
				company: narrowing.company || undefined,
				dispatchId: narrowing.dispatch || undefined,
				sort: sort === "-createdAt" ? undefined : sort,
			});
		// With no course, team or dispatch in the address there is nothing to
		// check first, so the list starts with the rest; a filter that may be
		// gone waits for its check, so Monopane is never sent one it refuses.
		// A company is a name, never refused.
		const early =
			askedCourse || askedManager || askedDispatch
				? null
				: read({
						search,
						course: "",
						status,
						department,
						location,
						manager: "",
						company: askedCompany,
						dispatch: "",
					});
		early?.catch(() => {});
		const [courses, may, managerName, companyParts, dispatchName, values] = await Promise.all([
			api.all<ApiCourse>("/courses"),
			permissionsOf(api),
			managerNamed(api, askedManager),
			askedCompany ? companyLinks(api, askedCompany) : Promise.resolve(null),
			askedDispatch
				? api
						.get<{ name: string }>(`/dispatches/${encodeURIComponent(askedDispatch)}`)
						.then((dispatch) => dispatch.name)
						// A dispatch that is gone, or one this person may not see, is no filter.
						.catch((failure) => {
							if (failure instanceof AdminRequestFailed && [403, 404].includes(failure.status)) {
								return null;
							}
							throw failure;
						})
				: Promise.resolve(null),
			workValues(api),
		]);
		const course = courses.some((known) => known.id === askedCourse) ? askedCourse : "";
		// A team whose manager is no longer here is no filter: Monopane refuses it.
		const manager = managerName ? askedManager : "";
		const company = askedCompany;
		const dispatch = dispatchName ? askedDispatch : "";
		const narrowing = { search, course, status, department, location, manager, company, dispatch };
		const narrowed = Boolean(
			search || course || status || department || location || manager || company || dispatch,
		);
		const page = await (early ?? read(narrowing));
		const shown = page.data.length;
		return {
			users: page.data.map((user) => ({
				id: user.id,
				name: nameOf(user),
				email: user.email,
				joinedOn: longDate(user.createdAt),
				href: `/admin/users/${user.id}`,
				deactivated: Boolean(user.deactivatedAt),
			})),
			moreHref:
				page.hasMore && page.nextCursor ? usersHref(narrowing, sort, page.nextCursor) : null,
			firstHref: cursor ? usersHref(narrowing, sort) : null,
			search,
			course,
			status,
			department,
			location,
			values,
			team: manager
				? {
						name: managerName ?? "",
						clearHref: usersHref({ ...narrowing, manager: "" }, sort),
					}
				: null,
			company:
				company && companyParts
					? { ...companyParts, clearHref: usersHref({ ...narrowing, company: "" }, sort) }
					: null,
			dispatch: dispatch
				? { name: dispatchName ?? "", clearHref: usersHref({ ...narrowing, dispatch: "" }, sort) }
				: null,
			courses: courses.map((known) => ({ value: known.id, label: known.title })),
			keep: {
				...(sort === "-createdAt" ? {} : { sort }),
				...(manager ? { manager } : {}),
				...(company ? { company } : {}),
				...(dispatch ? { dispatch } : {}),
			} as Record<string, string>,
			clearHref: narrowed ? usersHref({ search: "", course: "", status: "" }, sort) : null,
			narrowed,
			sort: {
				// Pressing a heading orders by it; pressing it again turns the order round.
				name: {
					href: usersHref(narrowing, sort === "displayName" ? "-displayName" : "displayName"),
					sorted:
						sort === "displayName"
							? "ascending"
							: sort === "-displayName"
								? "descending"
								: undefined,
				},
				joined: {
					href: usersHref(narrowing, sort === "-createdAt" ? "createdAt" : "-createdAt"),
					sorted:
						sort === "createdAt" ? "ascending" : sort === "-createdAt" ? "descending" : undefined,
				},
			},
			summary: cursor
				? `${shown} more`
				: narrowed
					? `${shown}${page.hasMore ? " or more" : ""} found`
					: page.hasMore
						? `The first ${shown}`
						: `${shown} in all`,
			canAdd: may.has("project.users.write") && canAddAhead(context),
			canUpdate: may.has("project.users.write"),
			addedLater: canAddAhead(context) ? null : addedWhenTheySignIn(context),
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export interface UserEnrollment {
	/** The enrolment, for dropping it or bringing it back. */
	id: string;
	/** In progress or completed: it can be dropped. */
	droppable: boolean;
	/** Dropped: it can be brought back. */
	restorable: boolean;
	courseTitle: string;
	/** The course in the editor. */
	courseHref: string;
	status: "In progress" | "Completed" | "Dropped";
	completed: boolean;
	enrolledOn: string;
	completedOn: string | null;
	/** Brought from another learning system: says so, with its certificate's number. */
	imported: string | null;
	/** Each completion before the course was started over, oldest first, in a line. */
	earlier: string[];
	/** Activities the user has finished in this course. */
	activitiesDone: number;
	/** Activities to finish in the course; null when the API does not say. */
	activitiesTotal: number | null;
	/** "3 of 8", or "3 done" when the total is not known. */
	progressLabel: string;
}

/** A quiz that limits attempts, as one user stands with it. */
export interface QuizAttemptsRow {
	enrollmentId: string;
	activityId: string;
	quizTitle: string;
	courseTitle: string;
	/** "1 of 3 used", or "2 used" for a quiz that only makes the user wait. */
	usedLabel: string;
	/** Every attempt is used. */
	usedUp: boolean;
	/** "Can try again at 2 December 2026, 14:30 UTC" while the user waits after a fail. */
	waitLabel: string | null;
	/** Only attempts that count can be given back. */
	canReset: boolean;
}

/** A learning path the person is enrolled in. */
export interface UserPath {
	title: string;
	href: string;
	status: "In progress" | "Completed" | "Dropped";
	completed: boolean;
	enrolledOn: string;
	completedOn: string | null;
}

export interface UserData {
	user: {
		id: string;
		name: string;
		email: string | null;
		reference: string;
		joinedOn: string;
		/** "Deactivated on 4 December 2026"; null while they can sign in. */
		deactivated: string | null;
		/** "240 points, 3 days in a row", while the academy has points on; else null. */
		points: string | null;
		/** Their contact in the academy's CRM, when they are matched to one. */
		crmRecordUrl: string | null;
	};
	/** Their department, job title, manager, ... and who reports to them. */
	work: WorkFacts;
	/** This person may enrol, drop, deactivate and invite. */
	canChange: boolean;
	/** An invitation can be emailed to them. */
	canInvite: boolean;
	/** What they can be enrolled in. */
	targets: { value: string; label: string }[];
	paths: UserPath[];
	/** The training required of them, each with its state and due date. */
	required: { title: string; href: string; state: string; status: string; due: string }[];
	/** The enrolments shown: narrowed to `status`, in `sort` order. */
	enrollments: UserEnrollment[];
	/** All the user's enrolments, before the filter. */
	enrollmentCount: number;
	/** The enrolment state the table is narrowed to; empty for none. */
	status: string;
	/** Order and filter links for the enrolments table. */
	sort: {
		course: { href: string; sorted?: "ascending" | "descending" };
		enrolled: { href: string; sorted?: "ascending" | "descending" };
	};
	keep: Record<string, string>;
	clearHref: string | null;
	/** The quizzes that limit attempts which the user has taken. */
	quizzes: QuizAttemptsRow[];
	/** Their live sessions: registered, waiting, attended or absent. */
	sessions: Awaited<ReturnType<typeof personSessions>>;
	/** Their hand-ins, newest first, each linked to its grading page. */
	handIns: Awaited<ReturnType<typeof personHandIns>>;
	done?: string;
	error?: string;
	/** What the user has done, newest first. */
	activity: {
		text: string;
		when: string;
		at: string;
		icon: "user-plus" | "book" | "check" | "award";
	}[];
	minutesLeft: number;
}

/** The orders of a user's enrolments; a leading "-" is descending. */
const ENROLLMENT_SORTS = ["-enrolled", "enrolled", "course", "-course"] as const;
type EnrollmentSort = (typeof ENROLLMENT_SORTS)[number];

/** How many lines of a user's activity their page shows. */
const ACTIVITY_SHOWN = 12;

const positive = (value: unknown): number | null =>
	typeof value === "number" && value > 0 ? value : null;

/**
 * The quizzes of an enrolment that limit attempts or make the user wait,
 * among those the user has submitted, with the attempts that still count.
 * From the enrolment's submissions and the project's quizzes, which the page
 * reads once for all of a person's enrolments.
 */
export function quizAttempts(
	enrollment: ApiEnrollment,
	/** The enrolment's submissions. */
	submitted: ApiSubmission[],
	/** The project's quizzes, by ID, in the order Monopane lists them. */
	quizzes: Map<string, ApiActivity>,
	courseTitle: string,
	/** Whether the person may give attempts back (`project.quiz_attempts.reset`). */
	mayReset: boolean,
): QuizAttemptsRow[] {
	const taken = new Set(submitted.map((submission) => submission.activityId));
	const rows: QuizAttemptsRow[] = [];
	if (taken.size === 0) return [];
	// In the course's order, as Monopane lists the quizzes.
	for (const quiz of quizzes.values()) {
		if (quiz.type !== "quiz" || !taken.has(quiz.id)) continue;
		const max = positive(quiz.config?.maxAttempts);
		const cooldown = positive(quiz.config?.cooldownMinutes);
		if (max === null && cooldown === null) continue;
		const counting = submitted
			.filter((submission) => submission.activityId === quiz.id && !submission.attemptsResetAt)
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		const used = counting.length;
		const last = counting[0];
		const retryAt =
			cooldown !== null && last && !last.passed
				? Date.parse(last.createdAt) + cooldown * 60_000
				: null;
		rows.push({
			enrollmentId: enrollment.id,
			activityId: quiz.id,
			quizTitle: quiz.title,
			courseTitle,
			usedLabel: max === null ? `${used} used` : `${used} of ${max} used`,
			usedUp: max !== null && used >= max,
			waitLabel:
				retryAt !== null && retryAt > Date.now()
					? `Can try again at ${dateAndTime(new Date(retryAt).toISOString())}`
					: null,
			canReset: mayReset && used > 0,
		});
	}
	return rows;
}

export function userPage(context: PageContext): Promise<PageResult<UserData>> {
	return signedIn(context, async (api, session) => {
		const userId = context.params.userId ?? "";
		const user = await found(context, api.get<ApiUser>(`/users/${userId}`));
		if (user instanceof Response) return user;
		const here = `/admin/users/${userId}`;
		// A quiz's attempts given back (`do=reset-attempts`); the rest is people.ts.
		const result = await handle(context, async (form) => {
			const changed = await personAction(context, api, user, form);
			if (changed) return changed;
			if (text(form, "do") !== "reset-attempts") {
				throw new AdminRequestFailed(400, "That cannot be done here.");
			}
			const enrollmentId = encodeURIComponent(text(form, "enrollment"));
			const activityId = encodeURIComponent(text(form, "activity"));
			await api.send(
				"POST",
				`/enrollments/${enrollmentId}/activities/${activityId}/attempts/reset`,
			);
			const quiz = text(form, "quiz").slice(0, 100);
			return go(context, here, quiz ? `Attempts reset for ${quiz}` : "Attempts reset", "attempts");
		});
		if (result instanceof Response) return result;
		// The person's progress and submissions are read for all their
		// enrolments at once, not enrolment by enrolment.
		const [
			enrollments,
			courses,
			pathEnrollments,
			paths,
			may,
			work,
			progress,
			submissions,
			points,
			sessions,
			assignments,
			crmRecordUrl,
		] = await Promise.all([
			api.all<ApiEnrollment>(`/users/${userId}/enrollments`, { include: "progress" }),
			api.all<ApiCourse>("/courses"),
			api.all<ApiPathEnrollment>(`/users/${userId}/path-enrollments`),
			api.all<ApiCourse>("/paths"),
			permissionsOf(api),
			workFacts(api, user),
			api.all<ApiProgress>("/progress", { userId }),
			api.all<ApiSubmission>("/submissions", { userId }),
			// Not found while the academy has points off.
			api
				.get<MyPoints>(`/users/${userId}/points`)
				.catch(() => null),
			personSessions(api, userId),
			// Nothing for an admin who may not read assignments, or an older Monopane.
			api
				.all<ApiAssignment>(`/users/${userId}/assignments`)
				.catch(() => []),
			// Nothing while the academy has no CRM connected.
			api
				.get<{ data: { recordUrl: string | null }[] }>("/crm-connection/people", { userId })
				.then((page) => page.data[0]?.recordUrl ?? null)
				.catch(() => null),
		]);
		// The quizzes, only when there is a submission to explain.
		const quizzes = new Map(
			(submissions.length > 0
				? await api.all<ApiActivity>("/activities", { type: "quiz", answers: "omit" })
				: []
			).map((quiz) => [quiz.id, quiz]),
		);
		const byEnrollment = <T extends { enrollmentId: string }>(items: T[]) => {
			const grouped = new Map<string, T[]>();
			for (const item of items) {
				grouped.set(item.enrollmentId, [...(grouped.get(item.enrollmentId) ?? []), item]);
			}
			return grouped;
		};
		const progressOf = byEnrollment(progress);
		const submissionsOf = byEnrollment(submissions);
		const canChange = may.has("project.users.write") && may.has("project.enrollments.write");
		const pathTitles = new Map(paths.map((path) => [path.id, path.title]));
		const asked = context.url.searchParams;
		const askedStatus = asked.get("status") ?? "";
		const status = ENROLLMENT_STATES.some((known) => known.value === askedStatus)
			? askedStatus
			: "";
		const askedSort = asked.get("sort") ?? "";
		const sort = (ENROLLMENT_SORTS as readonly string[]).includes(askedSort)
			? (askedSort as EnrollmentSort)
			: "-enrolled";
		const enrollmentsHref = (narrowTo: string, order: EnrollmentSort) => {
			const params = new URLSearchParams();
			if (narrowTo) params.set("status", narrowTo);
			if (order !== "-enrolled") params.set("sort", order);
			const query = params.toString();
			return `${here}${query ? `?${query}` : ""}#courses`;
		};
		const titles = new Map(courses.map((course) => [course.id, course.title]));
		const events: { at: string; text: string; icon: UserData["activity"][number]["icon"] }[] = [
			{ at: user.createdAt, text: "Added", icon: "user-plus" },
		];
		const rows = enrollments.map((enrollment) => {
			const course = titles.get(enrollment.courseId) ?? "a course that has been deleted";
			events.push({ at: enrollment.enrolledAt, text: `Enrolled in ${course}`, icon: "book" });
			for (const completion of [...(enrollment.earlierCompletions ?? []), enrollment]) {
				if (!completion.completedAt) continue;
				events.push({
					at: completion.completedAt,
					text: `Completed ${course}${completion.imported ? " in your old system" : ""}`,
					icon: "award",
				});
			}
			const progress = progressOf.get(enrollment.id) ?? [];
			const quizRows = quizAttempts(
				enrollment,
				submissionsOf.get(enrollment.id) ?? [],
				quizzes,
				titles.get(enrollment.courseId) ?? "A course that has been deleted",
				may.has("project.quiz_attempts.reset"),
			);
			const done = progress.filter((record) => record.status === "completed").length;
			for (const record of progress) {
				if (record.status === "completed" && record.completedAt) {
					events.push({
						at: record.completedAt,
						text: `Finished an activity in ${course}`,
						icon: "check",
					});
				}
			}
			return {
				id: enrollment.id,
				droppable: enrollment.status !== "dropped",
				restorable: enrollment.status === "dropped",
				courseTitle: titles.get(enrollment.courseId) ?? "A course that has been deleted",
				courseHref: `/admin/courses/${enrollment.courseId}`,
				status: stateLabel(enrollment.status),
				completed: enrollment.status === "completed",
				enrolledOn: longDate(enrollment.enrolledAt),
				completedOn: enrollment.completedAt ? longDate(enrollment.completedAt) : null,
				imported: enrollment.imported ? `Completed${inOldSystem(enrollment.imported)}` : null,
				earlier: (enrollment.earlierCompletions ?? []).map(
					({ completedAt, imported }) =>
						`Completed before${completedAt ? `, on ${longDate(completedAt)}` : ""}${imported ? inOldSystem(imported) : ""}`,
				),
				activitiesDone: enrollment.progress?.completed ?? done,
				activitiesTotal: enrollment.progress?.total ?? null,
				progressLabel: enrollment.progress
					? `${enrollment.progress.completed} of ${enrollment.progress.total} activities`
					: `${done} done`,
				apiStatus: enrollment.status,
				enrolledAt: enrollment.enrolledAt,
				quizzes: quizRows,
			};
		});
		const byCourse = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
			a.courseTitle.localeCompare(b.courseTitle);
		const byEnrolled = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
			a.enrolledAt.localeCompare(b.enrolledAt);
		const order = sort.endsWith("course") ? byCourse : byEnrolled;
		const shown = rows
			.filter((row) => !status || row.apiStatus === status)
			.sort((a, b) => (sort.startsWith("-") ? order(b, a) : order(a, b)))
			.map(({ apiStatus: _status, enrolledAt: _at, quizzes: _quizzes, ...row }) => row);
		return {
			user: {
				id: user.id,
				name: nameOf(user),
				email: user.email,
				reference: plainReference(user.externalId),
				joinedOn: longDate(user.createdAt),
				deactivated: user.deactivatedAt ? `Deactivated on ${longDate(user.deactivatedAt)}` : null,
				points: points ? pointsLine(points, context.locals.t) : null,
				crmRecordUrl,
			},
			work,
			canChange,
			canInvite: canChange && canInvite(context) && Boolean(user.email),
			targets: canChange ? await enrollable(api) : [],
			paths: pathEnrollments
				.map((enrollment) => ({
					title: pathTitles.get(enrollment.pathId) ?? "A path that has been deleted",
					href: `/admin/paths/${enrollment.pathId}`,
					status: stateLabel(enrollment.status),
					completed: enrollment.status === "completed",
					enrolledOn: longDate(enrollment.enrolledAt),
					completedOn: enrollment.completedAt ? longDate(enrollment.completedAt) : null,
				}))
				.sort((a, b) => a.title.localeCompare(b.title)),
			required: assignments.map((a) => ({
				title: a.title ?? "A course that was deleted",
				href: `/admin/training/assignments/${a.id}`,
				state: a.state,
				status: STATE_LABEL[a.state] ?? a.state,
				due: longDate(a.dueAt),
			})),
			enrollments: shown,
			enrollmentCount: rows.length,
			status,
			sort: {
				course: {
					href: enrollmentsHref(status, sort === "course" ? "-course" : "course"),
					sorted: sort === "course" ? "ascending" : sort === "-course" ? "descending" : undefined,
				},
				enrolled: {
					href: enrollmentsHref(status, sort === "-enrolled" ? "enrolled" : "-enrolled"),
					sorted:
						sort === "enrolled" ? "ascending" : sort === "-enrolled" ? "descending" : undefined,
				},
			},
			keep: (sort === "-enrolled" ? {} : { sort }) as Record<string, string>,
			clearHref: status ? enrollmentsHref("", sort) : null,
			quizzes: rows
				.flatMap((row) => row.quizzes)
				.sort(
					(a, b) =>
						a.courseTitle.localeCompare(b.courseTitle) || a.quizTitle.localeCompare(b.quizTitle),
				),
			sessions,
			handIns: await personHandIns(api, user.id).catch(() => []),
			done: result.error ? undefined : doneMessage(context),
			error: result.error,
			activity: events
				.sort((a, b) => b.at.localeCompare(a.at))
				.slice(0, ACTIVITY_SHOWN)
				.map((event) => ({
					text: event.text,
					when: dateAndTime(event.at),
					at: event.at,
					icon: event.icon,
				})),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
