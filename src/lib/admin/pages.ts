/**
 * What each page of the admin area does. As with the user pages
 * (../pages.ts), a page file calls one function here and draws the result.
 *
 * Every function starts with `signedIn`: no admin session, no page. The
 * middleware (src/middleware.ts) adds the rest of the protection to every
 * address under /admin: it refuses a form sent from another site, and marks
 * the reply as private and not to be shown inside another page.
 */
import { forgetContent } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { recentChanges } from "../release-notes";
import { type AdminApi, AdminRequestFailed, AdminSignedOut, FieldRefused, adminApi } from "./api";
import { waitingCount } from "./grading";
import { plainReference } from "./plain-words";
import type { AdminSession } from "./session";
import { ADMIN_HOME } from "./sign-in";
import { type State, stateOf } from "./state";
import type { ApiSummary } from "./training";

const page = <T>(data: T): PageResult<T> => ({ data });
const respond = <T>(response: Response): PageResult<T> => ({ response });

/** Where signing in starts, coming back to `path` afterwards. */
export const signInPath = (path: string) => `/admin/sign-in?next=${encodeURIComponent(path)}`;

/**
 * Run `load` for the signed-in admin. Without a session, or when Monopane
 * says the session has ended, the admin is sent to sign in and brought back.
 * `load` returns what the page draws, or a reply of its own (a redirect after
 * a form was dealt with).
 */
export async function signedIn<T>(
	context: PageContext,
	load: (api: AdminApi, session: AdminSession) => Promise<T | Response>,
): Promise<PageResult<T>> {
	// After signing in again the admin comes back to the page, never to a form
	// post: a form is not sent again by itself, and the page says to send it.
	const here = backTo(context.url, context.request.method);
	const session = context.locals.admin;
	if (!session) return respond(context.redirect(signInPath(here)));
	const api = adminApi(context.locals.config, session);
	// What this person may change, asked for alongside the page's own reads.
	// Should it fail, they are offered nothing (`mayChange`); the page's own
	// reads say why.
	context.locals.adminMay = permissionsOf(api).catch(() => new Set<string>());
	// Whether the project asks for approval before publishing, from the same read.
	context.locals.adminApproval = projectOf<{ contentApproval?: boolean; permissions?: string[] }>(
		api,
	)
		.then((project) => project.contentApproval === true)
		.catch(() => false);
	// The menu's count of work waiting to be graded, asked for alongside too
	// when a page is drawn (a form is answered with a redirect).
	if (context.request.method === "GET") {
		context.locals.adminWaiting = waitingCount(api).catch(() => null);
	}
	try {
		const result = await load(api, session);
		if (!(result instanceof Response)) return (await elsewhere(context)) ?? page(result);
		// A form was dealt with, so what users see may have changed.
		if (context.request.method !== "GET") forgetContent();
		return respond(result);
	} catch (error) {
		if (error instanceof AdminSignedOut) return respond(context.redirect(signInPath(here)));
		const away = await elsewhere(context);
		if (away) return away;
		throw error;
	}
}

/** Someone who sees only Dispatches (`dispatchesOnly`) is sent there from any other page. */
async function elsewhere(context: PageContext): Promise<PageResult<never> | null> {
	return context.url.pathname !== "/admin/dispatches" &&
		dispatchesOnly(await context.locals.adminMay)
		? respond(context.redirect("/admin/dispatches"))
		: null;
}

/**
 * A file Monopane makes (a CSV, a course's package), handed on to the
 * browser as a download: its type, and its name as Monopane gives it, else
 * `name`. When Monopane refuses it, the admin goes back to `back` with why.
 */
export async function download(
	context: PageContext,
	back: string,
	read: (api: AdminApi) => Promise<Response>,
	type: string,
	name: string,
): Promise<Response> {
	const result = await signedIn<never>(context, async (api) => {
		try {
			const file = await read(api);
			return new Response(file.body, {
				headers: {
					"Content-Type": file.headers.get("Content-Type") ?? type,
					"Content-Disposition":
						file.headers.get("Content-Disposition") ?? `attachment; filename="${name}"`,
				},
			});
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			return context.redirect(`${back}?error=${encodeURIComponent(failure.message)}`, 303);
		}
	});
	return result.response ?? new Response("Not found", { status: 404 });
}

/** A refusal a download sent the admin back with (`download`). */
export const errorMessage = (context: PageContext) =>
	context.url.searchParams.get("error")?.slice(0, 300) || undefined;

// --- What every page does --------------------------------------------------------

/** What every admin page carries besides its own data. */
export interface AdminPage {
	done?: string;
	/** What stays on the page until dismissed: addresses not found, a rule that reaches nobody. */
	keep?: string;
	error?: string;
	/** A refusal about one field, by its name: drawn under that field. */
	errors?: Record<string, string>;
	minutesLeft: number;
}

/** A form's field, trimmed; "" when it was not sent. */
export const text = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === "string" ? value.trim() : "";
};

/** What the last form did, shown once at the top of the page. A page that answers a post itself never shows the one in its address: that was the earlier form's. */
export const doneMessage = (context: PageContext) =>
	context.request.method === "POST"
		? undefined
		: context.url.searchParams.get("done")?.slice(0, 200);

/** What a form left on the page for the admin to read and dismiss (`go`'s `keep`). */
export const keepMessage = (context: PageContext) =>
	context.url.searchParams.get("keep")?.slice(0, 1500) || undefined;

/** Until the admin's sign-in ends, in whole minutes. */
export const minutesLeft = (expires: number) =>
	Math.max(1, Math.floor((expires - Date.now()) / 60000));

/** "4 December 2026". */
export const longDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** After a form: back to `path`, saying what was done. */
export const go = (context: PageContext, path: string, message: string, anchor = "", keep = "") =>
	context.redirect(
		`${path}${path.includes("?") ? "&" : "?"}done=${encodeURIComponent(message)}${keep ? `&keep=${encodeURIComponent(keep)}` : ""}${anchor ? `#${anchor}` : ""}`,
		303,
	);

/** What a form held, to draw it again when it was refused. */
const formValues = (form: FormData): Record<string, string> =>
	Object.fromEntries(
		[...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"),
	);

/**
 * Deal with a form if one was sent. Returns the redirect on success; when
 * Monopane refuses, the reason and what was typed, for the page to show: a
 * refusal about one field (`FieldRefused`) as `errors`, under that field, and
 * any other as `error`, above the page.
 */
export async function handle(
	context: PageContext,
	/** Answers with a redirect, or with `{}` for the page to answer the post itself. */
	act: (form: FormData) => Promise<Response | Record<string, never>>,
): Promise<
	Response | { error?: string; errors?: Record<string, string>; typed?: Record<string, string> }
> {
	if (context.request.method !== "POST") return {};
	const form = await context.request.formData();
	try {
		return await act(form);
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		if (failure instanceof FieldRefused) {
			return { errors: { [failure.name]: failure.message }, typed: formValues(form) };
		}
		return { error: failure.message, typed: formValues(form) };
	}
}

/** Read something by its address, or answer "Page not found". */
export async function found<T>(context: PageContext, read: Promise<T>): Promise<T | Response> {
	try {
		return await read;
	} catch (failure) {
		if (failure instanceof AdminRequestFailed && failure.status === 404)
			return context.rewrite("/404");
		throw failure;
	}
}

// --- What the signed-in person may change -------------------------------------

const projectByApi = new WeakMap<AdminApi, Promise<unknown>>();

/** The project, as Monopane answers it to the signed-in person, asked once per request. */
export function projectOf<T extends { permissions?: string[] }>(api: AdminApi): Promise<T> {
	let asked = projectByApi.get(api);
	if (!asked) {
		asked = api.get<T>("");
		projectByApi.set(api, asked);
	}
	return asked as Promise<T>;
}

/** What the signed-in person may do in this project, as Monopane lists it (`permissions`). */
export const permissionsOf = (api: AdminApi): Promise<ReadonlySet<string>> =>
	projectOf(api).then((project) => new Set(project.permissions ?? []));

/**
 * A recipient, a client's person who collects their packages (Monopane lets
 * them download packages and read neither courses nor people): the admin area
 * is Dispatches, nothing else.
 */
export const dispatchesOnly = (may: ReadonlySet<string> | undefined): boolean =>
	Boolean(
		may?.has("project.dispatches.download") &&
			!may.has("project.content.read") &&
			!may.has("project.users.read"),
	);

/**
 * A recipient of one company, a client's training lead (Monopane lets them
 * download packages, read their people and no course): the admin area is My company and
 * their company's dispatches, nothing else.
 */
export const companyOnly = (may: ReadonlySet<string> | undefined): boolean =>
	Boolean(
		may?.has("project.dispatches.download") &&
			!may.has("project.content.read") &&
			may.has("project.users.read"),
	);

/**
 * Whether the signed-in person may make a change that takes `permission`
 * (Monopane's name for it). A page shows a change only to someone Monopane
 * lets make it: a viewer sees none, and is told so in one line.
 */
export async function mayChange(context: PageContext, permission: string): Promise<boolean> {
	const may = await context.locals.adminMay;
	return may?.has(permission) ?? false;
}

/**
 * Whether the signed-in person's "Publish" submits for review instead: the
 * project asks for approval before publishing, and Monopane does not let
 * them approve (`project.content.publish`, an owner or admin as themselves).
 */
export async function submitsForReview(context: PageContext): Promise<boolean> {
	return (
		(await context.locals.adminApproval) === true &&
		!(await mayChange(context, "project.content.publish"))
	);
}

/** Set on the page an admin comes back to when a form they sent was not dealt with. */
export const RESEND_PARAM = "resend";

/**
 * Where to bring the admin back to after signing in again: the page they
 * were on, with its query. After a form post, the page the form was on, with
 * a note that it was not sent.
 */
export function backTo(url: URL, method: string): string {
	const search = new URLSearchParams(url.search);
	search.delete(RESEND_PARAM);
	if (method !== "GET" && method !== "HEAD") search.set(RESEND_PARAM, "1");
	const query = search.toString();
	return `${url.pathname}${query ? `?${query}` : ""}`;
}

/** What to tell an admin who came back after a form was not sent; null otherwise. */
export function resendNotice(url: URL): string | null {
	return url.searchParams.get(RESEND_PARAM) === "1"
		? "Your sign-in ended before that change was sent, so nothing was changed. Send it again."
		: null;
}

/**
 * Whether a request that changes something came from this site's own pages.
 * A browser always says where a form was sent from (`Origin`); a form on
 * another site cannot pretend to be this one. Used by the middleware for
 * every such request under /admin.
 */
export function fromThisSite(request: Request, url: URL): boolean {
	if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
	return request.headers.get("Origin") === url.origin;
}

/** Whether an address is part of the admin area. */
export function isAdminPath(pathname: string): boolean {
	return pathname === ADMIN_HOME || pathname.startsWith(`${ADMIN_HOME}/`);
}

/** Headers for every reply from the admin area: never stored, never framed. */
export function protectAdminReply(headers: Headers): void {
	headers.set("Cache-Control", "private, no-store");
	headers.set("Content-Security-Policy", "frame-ancestors 'none'");
	headers.set("X-Frame-Options", "DENY");
	headers.set("Referrer-Policy", "same-origin");
}

// --- The courses page: every course, drafts included --------------------------

interface ApiCourse {
	id: string;
	title: string;
	slug: string;
	description?: string | null;
	status: "draft" | "published" | "archived";
	updatedAt: string;
}

export interface AdminCourseRow {
	id: string;
	title: string;
	slug: string;
	description: string | null;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	/** "25 November 2026" */
	updatedOn: string;
	/** The course as users see it; null for a draft, which they cannot. */
	viewHref: string | null;
	editHref: string;
	/** A search found it in this lesson, not in its title or address. */
	foundIn: string | null;
}

export interface AdminHomeData {
	courses: AdminCourseRow[];
	/** How many courses there are before the search narrows them. */
	total: number;
	/** What was searched for; empty when nothing was. */
	search: string;
	clearHref: string;
	/** The link that orders by each column, and which one the list is ordered by. */
	sort: {
		title: { href: string; sorted?: "ascending" | "descending" };
		changed: { href: string; sorted?: "ascending" | "descending" };
	};
	done?: string;
	published: number;
	drafts: number;
	/** How much longer this sign-in lasts, in whole minutes. */
	minutesLeft: number;
}

const COURSE_SORTS = ["-changed", "changed", "title", "-title"] as const;
type CourseSort = (typeof COURSE_SORTS)[number];

function coursesHref(search: string, sort: CourseSort): string {
	const params = new URLSearchParams();
	if (search) params.set("q", search);
	if (sort !== "-changed") params.set("sort", sort);
	const query = params.toString();
	return query ? `/admin/courses?${query}` : "/admin/courses";
}

export function coursesPage(context: PageContext): Promise<PageResult<AdminHomeData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const search = (asked.get("q") ?? "").trim().slice(0, 200);
		const sort = COURSE_SORTS.find((known) => known === asked.get("sort")) ?? "-changed";
		// A search also asks Monopane for the courses whose lessons hold the
		// words, drafts included (one more read).
		const [courses, inLessons] = await Promise.all([
			api.all<ApiCourse>("/courses"),
			search
				? api.get<{ data: { id: string; lessons: { title: string }[] }[] }>("/search", {
						q: search,
						kind: "course",
						status: "any",
						limit: 50,
					})
				: Promise.resolve({ data: [] }),
		]);
		const foundIn = new Map(
			inLessons.data
				.filter((hit) => hit.lessons.length > 0)
				.map((hit) => [hit.id, hit.lessons[0].title]),
		);
		// A project has few courses, so they are searched by name and ordered here.
		const wanted = search.toLowerCase();
		const byName = (course: ApiCourse) =>
			course.title.toLowerCase().includes(wanted) || course.slug.toLowerCase().includes(wanted);
		const direction = sort.startsWith("-") ? -1 : 1;
		const shown = courses
			.filter((course) => !wanted || byName(course) || foundIn.has(course.id))
			.sort((a, b) =>
				sort.endsWith("title")
					? direction * a.title.localeCompare(b.title)
					: direction * a.updatedAt.localeCompare(b.updatedAt),
			);
		const rows = shown.map((course) => ({
			id: course.id,
			title: course.title,
			slug: course.slug,
			description: course.description ?? null,
			published: course.status === "published",
			state: stateOf(course.status),
			updatedOn: longDate(course.updatedAt),
			viewHref: course.status === "published" ? `/courses/${course.slug}` : null,
			editHref: `/admin/courses/${course.id}`,
			foundIn: wanted && !byName(course) ? (foundIn.get(course.id) ?? null) : null,
		}));
		return {
			courses: rows,
			total: courses.length,
			search,
			clearHref: coursesHref("", sort),
			sort: {
				title: {
					href: coursesHref(search, sort === "title" ? "-title" : "title"),
					sorted: sort === "title" ? "ascending" : sort === "-title" ? "descending" : undefined,
				},
				changed: {
					href: coursesHref(search, sort === "-changed" ? "changed" : "-changed"),
					sorted: sort === "changed" ? "ascending" : sort === "-changed" ? "descending" : undefined,
				},
			},
			done: doneMessage(context),
			published: courses.filter((course) => course.status === "published").length,
			drafts: courses.filter((course) => course.status !== "published").length,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- The front page: how the academy is doing --------------------------------

interface ApiCourseStats {
	totalEnrollments: number;
	activeEnrollments: number;
	completedEnrollments: number;
}
interface ApiUser {
	id: string;
	externalId: string;
	displayName: string | null;
	email: string | null;
	createdAt: string;
}
interface ApiProjectStats {
	totalUsers: number;
	activeUsers: number;
	totalEnrollments: number;
	activeEnrollments: number;
	completedEnrollments: number;
	completionRate: number;
	/** Each course with an enrolment, with its counts; a course without one is left out. */
	courses?: (ApiCourseStats & { courseId: string })[];
}
interface Listed<T> {
	data: T[];
	hasMore: boolean;
}

export interface OverviewData {
	stats: { label: string; value: string | number; hint?: string }[];
	/** What is left to do before the academy is in use; empty once all is done. */
	steps: { label: string; hint?: string; done: boolean; href?: string }[];
	setUp: boolean;
	recentUsers: { name: string; email: string | null; joinedOn: string; href: string }[];
	courses: {
		title: string;
		href: string;
		published: boolean;
		/** Draft, in review or published (state.ts). */
		state: State;
		enrolled: number;
		completed: number;
	}[];
	/**
	 * When Monopane runs the academy from a template, which moves it to each
	 * new version by itself: the version and what changed lately. Null for
	 * your own copy, whose changes are yours.
	 */
	whatsNew: {
		version: string | null;
		changes: { text: string; when: string; at: string }[];
	} | null;
	/** Nothing is sent to the CRM until someone acts: a line linking to CRM. */
	crmStopped: boolean;
	/** Required training overdue or expired now: a line linking to the report. */
	overdue: number;
	/** How much work waits to be graded ("3", "100+"); null when none. */
	waiting: string | null;
	minutesLeft: number;
}

/** How many of the newest users the front page shows. */
const RECENT_USERS = 5;

export function overviewPage(context: PageContext): Promise<PageResult<OverviewData>> {
	return signedIn(context, async (api, session) => {
		if (companyOnly(await context.locals.adminMay)) return context.redirect("/admin/company");
		const [courses, users, totals, crm, training] = await Promise.all([
			api.all<ApiCourse>("/courses"),
			api.get<Listed<ApiUser>>("/users", { limit: RECENT_USERS }),
			api.get<ApiProjectStats>("/stats"),
			// Not found while the academy has no CRM connected.
			api
				.get<{ state: string }>("/crm-connection")
				.catch(() => null),
			// The report's summary alone; the Overview shows without it.
			api
				.get<{ summary: ApiSummary[] }>("/compliance", { limit: 1 })
				.catch(() => null),
		]);
		// Each course's counts come with the totals: one request, however many courses.
		const numbers = new Map((totals.courses ?? []).map((row) => [row.courseId, row]));
		const enrolled = totals.totalEnrollments;
		const published = courses.filter((course) => course.status === "published").length;
		const steps = [
			{
				label: "Make a course",
				hint: "A course is a set of lessons. It starts as a draft.",
				done: courses.length > 0,
				href: "/admin/courses/new",
			},
			{
				label: "Publish a course",
				hint: "Users see a course once it, its lessons and their activities are published.",
				done: published > 0,
				href: "/admin/courses",
			},
			{
				label: "Have someone sign in",
				hint: "Add people under People, or send them the address of the academy.",
				done: totals.totalUsers > 0,
				href: "/admin/users",
			},
			{
				label: "See a first enrollment",
				hint: "A user enrolls from a course's page.",
				done: enrolled > 0,
			},
		];
		return {
			stats: [
				{
					label: "People",
					value: totals.totalUsers,
					hint: `${totals.activeUsers} active this week`,
				},
				{
					label: "Enrollments",
					value: enrolled,
					hint: `${totals.activeEnrollments} in progress`,
				},
				{
					label: "Completions",
					value: totals.completedEnrollments,
					hint:
						enrolled > 0 ? `${Math.round(totals.completionRate * 100)}% of enrollments` : undefined,
				},
				{
					label: "Published courses",
					value: published,
					hint: `${courses.length - published} in draft`,
				},
			],
			steps,
			setUp: steps.every((step) => step.done),
			recentUsers: users.data.map((user) => ({
				name: user.displayName ?? user.email ?? plainReference(user.externalId),
				email: user.email,
				joinedOn: longDate(user.createdAt),
				href: `/admin/users/${user.id}`,
			})),
			courses: courses.map((course) => ({
				title: course.title,
				href: `/admin/courses/${course.id}`,
				published: course.status === "published",
				state: stateOf(course.status),
				enrolled: numbers.get(course.id)?.totalEnrollments ?? 0,
				completed: numbers.get(course.id)?.completedEnrollments ?? 0,
			})),
			whatsNew: context.locals.config.template
				? {
						version: context.locals.config.templateVersion,
						changes: recentChanges().map((change) => ({
							text: change.text,
							when: longDate(change.date),
							at: change.date,
						})),
					}
				: null,
			crmStopped: crm !== null && crm.state !== "active",
			overdue: (training?.summary ?? []).reduce((sum, row) => sum + row.overdue + row.expired, 0),
			waiting: (await context.locals.adminWaiting) ?? null,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** The list's address the visitor came from, with its search, filters, order and page; the bare list when they did not come from it. */
export function listHref(context: PageContext, path: string): string {
	try {
		const from = new URL(context.request.headers.get("referer") ?? "");
		if (from.origin === context.url.origin && from.pathname === path) return path + from.search;
	} catch {}
	return path;
}
