/**
 * Sending a course to another learning system (an LMS): what the course's
 * Dispatches tab does (/admin/courses/<id>/dispatches).
 *
 * A dispatch is the course sent to one place, such as a client's LMS, as a
 * small SCORM package. The package holds a launcher, not the course: the
 * course keeps playing from Monopane, so a change reaches every LMS at once,
 * and a dispatch turned off shows a short message there instead. Each
 * person that LMS sends becomes a user of this academy. Or the LMS launches
 * it through LTI 1.3 (its own page, below): the LMS then signs who each
 * person is and receives their grade, and the package does not play. That
 * LMS is registered for the one dispatch, or once for the project as an LMS
 * platform (lib/admin/platforms.ts) that offers the course to its teachers.
 * Making one, changing its limits, turning it off and deleting it, replacing
 * its package's key, downloading its package, setting up LTI and reading who
 * is in an LMS course are for the project's owners and admins; Monopane refuses anyone
 * else and the page says so. A local admin with the role Recipient (a
 * client's person) downloads packages too: /admin/dispatches lists every
 * dispatch of the project, with its packages for whoever may, and is all a
 * Recipient sees of the admin area.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, usersById } from "./api";
import { type ApiCourse, type CourseHead, courseHead, optional } from "./content";
import {
	type AdminPage,
	dispatchesOnly,
	doneMessage,
	download,
	errorMessage,
	found,
	go,
	handle,
	longDate,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import {
	type ApiLtiRegistration,
	listPlatforms,
	platformPath,
	registrationFacts,
	registrationFrom,
	registrationValues,
} from "./platforms";

type DispatchState = "active" | "off" | "expired" | "full";
type Format = "scorm12" | "scorm2004";

interface ApiDispatch {
	id: string;
	courseId: string;
	courseTitle: string;
	name: string;
	enabled: boolean;
	state: DispatchState;
	maxUsers: number | null;
	expiresAt: string | null;
	allowedOrigins: string[];
	userCount: number;
	launchCount: number;
	lastLaunchAt: string | null;
	/** The LMS that launches it through LTI 1.3, if any. */
	lti: { issuer: string } | null;
	/** The project's LTI platform that offers it instead, if any. */
	ltiPlatformId: string | null;
	/** Who bought its seats at checkout, for their own LMS; null when made here. */
	buyerId?: string | null;
}

/** One dispatch, as its row shows it. */
export interface DispatchRow {
	id: string;
	name: string;
	enabled: boolean;
	state: DispatchState;
	/** What the badge says. */
	stateLabel: string;
	/** Users, launches and end, in a line. */
	summary: string;
	/** Where its package is downloaded, by format; none while it is launched through LTI. */
	packages: { label: string; href: string }[];
	/** Launched through LTI 1.3 (a registration of its own or a platform), and where that is set up. */
	lti: boolean;
	ltiHref: string;
	/** Where its name and limits are changed. */
	limitsHref: string;
	/** The People page narrowed to the people this dispatch made. */
	peopleHref: string;
}

export interface DispatchesData extends AdminPage {
	course: CourseHead;
	dispatches: DispatchRow[];
	/** The project's LTI platforms a new dispatch may be offered on. */
	platforms: { id: string; name: string }[];
	values: Record<string, string>;
}

const STATE_LABEL: Record<DispatchState, string> = {
	active: "Active",
	off: "Off",
	expired: "Ended",
	full: "Full",
};

const FORMATS: { format: Format; label: string }[] = [
	{ format: "scorm12", label: "SCORM 1.2" },
	{ format: "scorm2004", label: "SCORM 2004" },
];

function summary(
	dispatch: ApiDispatch,
	platforms: Map<string, string>,
	buyers: Map<string, string>,
): string {
	const users =
		dispatch.maxUsers === null
			? `${dispatch.userCount} ${dispatch.userCount === 1 ? "user" : "users"}`
			: `${dispatch.userCount} of ${dispatch.maxUsers} users`;
	const opened =
		dispatch.launchCount === 0 || !dispatch.lastLaunchAt
			? "not opened yet"
			: `opened ${dispatch.launchCount} ${dispatch.launchCount === 1 ? "time" : "times"}, last on ${longDate(dispatch.lastLaunchAt)}`;
	const ends = dispatch.expiresAt ? `ends ${longDate(dispatch.expiresAt)}` : null;
	const lti = dispatch.ltiPlatformId
		? `offered by ${platforms.get(dispatch.ltiPlatformId) ?? "an LTI platform"}`
		: dispatch.lti
			? "LTI 1.3"
			: null;
	// Bought at checkout: the buyer's orders are under Sales, Orders.
	const buyer = dispatch.buyerId ? buyers.get(dispatch.buyerId) : undefined;
	const bought = dispatch.buyerId ? (buyer ? `bought by ${buyer}` : "bought at checkout") : null;
	return [bought, users, opened, ends, lti].filter(Boolean).join(" · ");
}

const dispatchesPath = (courseId: string) => `/admin/courses/${courseId}/dispatches`;

/** Every dispatch of the project, in one list. */
export const PROJECT_DISPATCHES_PATH = "/admin/dispatches";

/** Where a dispatch's package is downloaded through this site. */
export const packagePath = (courseId: string, dispatchId: string, format: Format) =>
	`${dispatchesPath(courseId)}/${dispatchId}/package?format=${format}`;

/** The end of the day a date names, in UTC, or null when none was given. */
function endOfDay(value: string | undefined): string | null {
	if (!value) return null;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new AdminRequestFailed(400, "Give the end date as a date, such as 2027-06-30.");
	}
	return new Date(`${value}T23:59:59Z`).toISOString();
}

/** A dispatch's name and limits for its form, and what they were (`...Was`), to tell a change. */
function limitValues(dispatch: ApiDispatch): Record<string, string> {
	const values = {
		name: dispatch.name,
		maxUsers: dispatch.maxUsers?.toString() ?? "",
		endsOn: dispatch.expiresAt?.slice(0, 10) ?? "",
		allowedOrigins: dispatch.allowedOrigins.join(" "),
	};
	return {
		...values,
		...Object.fromEntries(Object.entries(values).map(([name, value]) => [`${name}Was`, value])),
	};
}

/**
 * The name and limits a form changed, and no other: an end set to the minute
 * elsewhere, or seats bought while the form was open, stay as they are. A new
 * dispatch's form has no `...Was`, so it sends whatever was filled in.
 */
function limitsFrom(form: FormData) {
	const changed = (name: string) => text(form, name) !== text(form, `${name}Was`);
	const limit = text(form, "maxUsers");
	const maxUsers = limit === "" ? null : Number(limit);
	if (changed("maxUsers") && maxUsers !== null && (!Number.isInteger(maxUsers) || maxUsers < 1)) {
		throw new AdminRequestFailed(400, "The number of users is a whole number, 1 or more.");
	}
	return {
		...(changed("name") && { name: text(form, "name") }),
		...(changed("maxUsers") && { maxUsers }),
		...(changed("endsOn") && { expiresAt: endOfDay(optional(form, "endsOn")) }),
		...(changed("allowedOrigins") && {
			allowedOrigins: text(form, "allowedOrigins")
				.split(/[\s,]+/)
				.filter(Boolean),
		}),
	};
}

async function make(context: PageContext, api: AdminApi, courseId: string, form: FormData) {
	const platformId = optional(form, "ltiPlatformId");
	await api.send<ApiDispatch>("POST", "/dispatches", {
		courseId,
		...limitsFrom(form),
		ltiPlatformId: platformId ?? null,
	});
	return go(
		context,
		dispatchesPath(courseId),
		platformId
			? "Dispatch made. Teachers in that LMS can add the course from their content selection now."
			: "Dispatch made. Download its package from its menu and load it into their LMS.",
	);
}

/** The Dispatches tab is off (lib/settings.ts): its pages are not there. */
function dispatchesOff(context: PageContext): Response | null {
	return context.locals.settings.features.dispatches
		? null
		: new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

/** Dispatches as their rows show them, with who bought each and the platform that offers it. */
async function dispatchRows(
	api: AdminApi,
	dispatches: ApiDispatch[],
	platforms: { id: string; name: string }[],
): Promise<DispatchRow[]> {
	const platformNames = new Map(platforms.map((platform) => [platform.id, platform.name]));
	const buyerIds = [...new Set(dispatches.flatMap((item) => (item.buyerId ? [item.buyerId] : [])))];
	// A hundred buyers a request; one that cannot be read says "bought at checkout".
	const read = await usersById<{ id: string; displayName: string | null; email: string | null }>(
		api,
		buyerIds,
	);
	const buyers = new Map(
		[...read].flatMap(([id, user]) => {
			const name = user?.displayName ?? user?.email;
			return name ? [[id, name] as const] : [];
		}),
	);
	return dispatches.map((dispatch) => ({
		id: dispatch.id,
		name: dispatch.name,
		enabled: dispatch.enabled,
		state: dispatch.state,
		stateLabel: STATE_LABEL[dispatch.state] ?? dispatch.state,
		summary: summary(dispatch, platformNames, buyers),
		packages:
			dispatch.lti || dispatch.ltiPlatformId
				? []
				: FORMATS.map(({ format, label }) => ({
						label,
						href: packagePath(dispatch.courseId, dispatch.id, format),
					})),
		lti: Boolean(dispatch.lti || dispatch.ltiPlatformId),
		ltiHref: ltiPath(dispatch.courseId, dispatch.id),
		limitsHref: `${dispatchesPath(dispatch.courseId)}/${dispatch.id}/limits`,
		peopleHref: `/admin/users?dispatch=${encodeURIComponent(dispatch.id)}`,
	}));
}

/** One dispatch on the list of every dispatch, with its course. */
export interface ProjectDispatchRow extends DispatchRow {
	course: string;
}

/** A refusal read as `empty` (403 from Monopane); any other failure still fails. */
const refusedAs =
	<T>(empty: T) =>
	(failure: unknown): T => {
		if (failure instanceof AdminRequestFailed && failure.status === 403) return empty;
		throw failure;
	};

export interface ProjectDispatchesData extends AdminPage {
	dispatches: ProjectDispatchRow[];
}

/**
 * Every dispatch of the project in one list (/admin/dispatches): where a
 * client's person with the role Recipient collects their packages, and
 * where anyone who reads dispatches sees them all at once. It changes
 * nothing; a package's download is the course tab's.
 */
export function projectDispatchesPage(
	context: PageContext,
): Promise<PageResult<ProjectDispatchesData>> {
	return signedIn(context, async (api, session) => {
		// Turned off, it is still there for a Recipient, who has no other page.
		const off = dispatchesOff(context);
		if (off && !dispatchesOnly(await context.locals.adminMay)) return off;
		// A recipient does not read the LMS platforms: their rows then go
		// without those names.
		const [dispatches, platforms] = await Promise.all([
			api.all<ApiDispatch>("/dispatches"),
			listPlatforms(api).catch(refusedAs([])),
		]);
		const rows = await dispatchRows(api, dispatches, platforms);
		return {
			dispatches: rows.map((row, index) => {
				return {
					...row,
					packages: row.packages.map((pkg) => ({ ...pkg, href: `${pkg.href}&from=all` })),
					course: dispatches[index]?.courseTitle ?? "",
				};
			}),
			done: doneMessage(context),
			// A package the download refused comes back here with Monopane's reason.
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export function courseDispatchesPage(context: PageContext): Promise<PageResult<DispatchesData>> {
	const off = dispatchesOff(context);
	if (off) return Promise.resolve({ response: off });
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			const id = text(form, "id");
			if (action === "toggle-dispatch") {
				const enabled = text(form, "enabled") === "true";
				await api.send("PATCH", `/dispatches/${id}`, { enabled });
				return go(
					context,
					dispatchesPath(courseId),
					enabled ? "Dispatch turned on" : "Dispatch turned off: its packages now show a message",
				);
			}
			if (action === "replace-dispatch-key") {
				await api.send("POST", `/dispatches/${id}/key`);
				return go(
					context,
					dispatchesPath(courseId),
					"Package key replaced: packages downloaded before no longer work. Download the package again.",
				);
			}
			if (action === "delete-dispatch") {
				await api.send("DELETE", `/dispatches/${id}`);
				return go(context, dispatchesPath(courseId), "Dispatch deleted");
			}
			return make(context, api, courseId, form);
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const [dispatches, platforms] = await Promise.all([
			api.all<ApiDispatch>("/dispatches", { courseId }),
			listPlatforms(api),
		]);
		return {
			course: courseHead(course),
			dispatches: await dispatchRows(api, dispatches, platforms),
			platforms: platforms.map((platform) => ({ id: platform.id, name: platform.name })),
			values: result.typed ?? {},
			done: doneMessage(context),
			// A package the download refused comes back here with Monopane's reason.
			error: result.error ?? errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export interface DispatchLimitsData extends AdminPage {
	course: CourseHead;
	dispatch: { name: string; userCount: number };
	dispatchesHref: string;
	values: Record<string, string>;
}

/** Changing a dispatch's limits (/admin/courses/<id>/dispatches/<dispatchId>/limits), for whoever may. */
export function dispatchLimitsPage(context: PageContext): Promise<PageResult<DispatchLimitsData>> {
	const off = dispatchesOff(context);
	if (off) return Promise.resolve({ response: off });
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const dispatchId = context.params.dispatchId ?? "";
		const back = dispatchesPath(courseId);
		if (!(await mayChange(context, "project.dispatches.manage"))) return context.redirect(back);
		const result = await handle(context, async (form) => {
			await api.send("PATCH", `/dispatches/${dispatchId}`, limitsFrom(form));
			return go(context, back, "Limits saved: it keeps working in their LMS");
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const dispatch = await found(context, api.get<ApiDispatch>(`/dispatches/${dispatchId}`));
		if (dispatch instanceof Response) return dispatch;
		if (dispatch.courseId !== courseId) return context.rewrite("/404");
		return {
			course: courseHead(course),
			dispatch: { name: dispatch.name, userCount: dispatch.userCount },
			dispatchesHref: back,
			values: result.typed ?? limitValues(dispatch),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/**
 * A dispatch's package, fetched with the admin's token and handed to the
 * browser as a download. A refusal (a member, not an owner or admin) goes
 * back to the tab with Monopane's reason. It is there with the Dispatches tab
 * off too, for a Recipient: Monopane decides who may download.
 */
export async function dispatchPackage(context: PageContext): Promise<Response> {
	const courseId = context.params.courseId ?? "";
	const dispatchId = context.params.dispatchId ?? "";
	const format: Format =
		context.url.searchParams.get("format") === "scorm2004" ? "scorm2004" : "scorm12";
	// Monopane refuses a member, not an owner or admin: they go back with why,
	// to the list of every dispatch when that is where they came from.
	const back =
		context.url.searchParams.get("from") === "all"
			? PROJECT_DISPATCHES_PATH
			: dispatchesPath(courseId);
	return download(
		context,
		back,
		(api) => api.download(`/dispatches/${dispatchId}/package`, { format }),
		"application/zip",
		`course-${format}.zip`,
	);
}

// --- LTI 1.3 -----------------------------------------------------------------

/**
 * The other LMS launches the course through LTI 1.3 instead of a package: it
 * signs who each person is at every launch, and receives their grade. What
 * a dispatch's LTI page does (/admin/courses/<id>/dispatches/<dispatchId>/lti).
 * The LMS is registered for this dispatch alone, or is one of the project's
 * LTI platforms that offers the course. Either way, the page lists the LMS
 * courses it was launched or placed from and, for one, who is in it and who
 * has opened the course: read from that LMS when asked, and kept nowhere.
 */

interface ApiLtiContext {
	id: string;
	contextId: string;
	title: string | null;
	membersAvailable: boolean;
	updatedAt: string;
}

interface ApiDispatchLti {
	tool: { loginUrl: string; launchUrl: string; jwksUrl: string };
	registration: ApiLtiRegistration | null;
	platform: { id: string; name: string } | null;
	grades: { sent: number; failing: number; lastError: string | null };
	contexts: ApiLtiContext[];
}

interface ApiLtiMembers {
	context: ApiLtiContext;
	members: {
		ltiUserId: string;
		name: string | null;
		email: string | null;
		roles: string[];
		status: string;
		launched: boolean;
		launchCount: number;
		lastLaunchAt: string | null;
	}[];
	truncated: boolean;
}

/** One LMS course the dispatch was launched or placed from. */
export interface LmsCourseRow {
	id: string;
	title: string;
	/** When it was last launched or placed from. */
	meta: string;
	/** Where its members are shown, when its LMS shares them. */
	membersHref: string | null;
	/** Its members are what the page shows now. */
	shown: boolean;
}

/** One person in an LMS course, and whether they have opened the course. */
export interface LmsMemberRow {
	name: string;
	email: string | null;
	roles: string;
	opened: boolean;
	/** "Not yet", "Once", "3 times". */
	openedLabel: string;
	/** When they last opened it, if they have. */
	lastOpened: string | null;
}

export interface DispatchLtiData extends AdminPage {
	course: CourseHead;
	dispatch: { id: string; name: string };
	dispatchesHref: string;
	/** The project's LTI platform that offers the course, if one does. */
	platform: { name: string; href: string; grades: string } | null;
	/** The platforms it may be offered on instead: only while it has no registration of its own. */
	offerOn: { id: string; name: string }[];
	/** What the other LMS asks for. */
	tool: { name: string; value: string; code: boolean }[];
	/** The LMS it is registered with, if any. */
	registered: { title: string; items: { name: string; value: string; code?: boolean }[] } | null;
	/** A dynamic registration link, when one was just made. */
	link: { url: string; until: string } | null;
	/** Where the form that makes one posts. */
	linkAction: string;
	/** The LMS courses it was launched or placed from. */
	lmsCourses: LmsCourseRow[];
	/** The people in the LMS course asked for, read from their LMS just now. */
	members: { course: string; summary: string; rows: LmsMemberRow[] } | null;
	values: Record<string, string>;
}

const ltiPath = (courseId: string, dispatchId: string) =>
	`${dispatchesPath(courseId)}/${dispatchId}/lti`;

function gradesLine(lti: ApiDispatchLti, tokenUrl: string | null | undefined): string {
	if (tokenUrl === null) return "Not sent: no access token URL";
	return lti.grades.failing > 0
		? `${lti.grades.sent} sent, ${lti.grades.failing} failing: ${lti.grades.lastError ?? ""}`
		: `${lti.grades.sent} sent`;
}

function registeredFacts(lti: ApiDispatchLti): DispatchLtiData["registered"] {
	const r = lti.registration;
	return r ? registrationFacts(r, gradesLine(lti, r.authTokenUrl)) : null;
}

/** A role as an LMS names it, short: `...membership#Learner` is "Learner". */
export const roleName = (role: string) => role.split(/[#/]/).pop() || role;

const times = (count: number) =>
	count === 0 ? "Not yet" : count === 1 ? "Once" : `${count} times`;

/** The people in an LMS course, as the page lists them: who has not opened it first. */
export function memberRows(found: ApiLtiMembers): NonNullable<DispatchLtiData["members"]> {
	const rows = found.members
		.map((member) => ({
			name: member.name ?? member.ltiUserId,
			email: member.email,
			roles: member.roles.map(roleName).join(", ") || "None",
			opened: member.launched,
			openedLabel: member.launched ? times(Math.max(1, member.launchCount)) : "Not yet",
			lastOpened: member.lastLaunchAt ? longDate(member.lastLaunchAt) : null,
		}))
		.sort((a, b) => Number(a.opened) - Number(b.opened) || a.name.localeCompare(b.name));
	const opened = rows.filter((row) => row.opened).length;
	return {
		course: found.context.title ?? found.context.contextId,
		summary: `${opened} of ${rows.length} ${rows.length === 1 ? "person has" : "people have"} opened the course.${found.truncated ? " Only the first ones are shown." : ""}`,
		rows,
	};
}

export function dispatchLtiPage(context: PageContext): Promise<PageResult<DispatchLtiData>> {
	const off = dispatchesOff(context);
	if (off) return Promise.resolve({ response: off });
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const dispatchId = context.params.dispatchId ?? "";
		const path = ltiPath(courseId, dispatchId);
		// A link is made when asked for, and shown once: it is not kept anywhere,
		// so the form that makes it is answered with the page, not a redirect.
		let link: DispatchLtiData["link"] = null;
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "make-registration-link") {
				const made = await api.send<{ url: string; expiresAt: string }>(
					"POST",
					`/dispatches/${dispatchId}/lti/registration-link`,
				);
				link = { url: made.url, until: longDate(made.expiresAt) };
				return {};
			}
			if (action === "remove-lti") {
				await api.send("DELETE", `/dispatches/${dispatchId}/lti`);
				return go(
					context,
					path,
					"LTI removed: their LMS can no longer launch it, and its package plays again",
				);
			}
			if (action === "offer-on-platform") {
				await api.send("PATCH", `/dispatches/${dispatchId}`, {
					ltiPlatformId: text(form, "ltiPlatformId"),
				});
				return go(
					context,
					path,
					"Offered on the platform: its teachers can add the course from their content selection now",
				);
			}
			if (action === "take-off-platform") {
				await api.send("PATCH", `/dispatches/${dispatchId}`, { ltiPlatformId: null });
				return go(
					context,
					path,
					"Taken off the platform: their LMS can no longer launch it, and its package plays again",
				);
			}
			await api.send("PUT", `/dispatches/${dispatchId}/lti`, registrationFrom(form));
			return go(context, path, "LTI 1.3 set up: launches from their LMS play the course now");
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const dispatch = await found(context, api.get<ApiDispatch>(`/dispatches/${dispatchId}`));
		if (dispatch instanceof Response) return dispatch;
		if (dispatch.courseId !== courseId) return context.rewrite("/404");
		const [lti, platforms] = await Promise.all([
			api.get<ApiDispatchLti>(`/dispatches/${dispatchId}/lti`),
			listPlatforms(api),
		]);

		const reading = context.request.method === "GET";
		let error = result.error;
		// The people in one LMS course, read from that LMS when asked for.
		const shown = reading ? context.url.searchParams.get("people") : null;
		let members: DispatchLtiData["members"] = null;
		if (shown && lti.contexts.some((c) => c.id === shown)) {
			try {
				members = memberRows(
					await api.get<ApiLtiMembers>(`/dispatches/${dispatchId}/lti/contexts/${shown}/members`),
				);
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
			}
		}

		const platformTokenUrl = lti.platform
			? (platforms.find((p) => p.id === lti.platform?.id)?.registration?.authTokenUrl ?? null)
			: undefined;
		return {
			course: courseHead(course),
			dispatch: { id: dispatch.id, name: dispatch.name },
			dispatchesHref: dispatchesPath(courseId),
			platform: lti.platform
				? {
						name: lti.platform.name,
						href: platformPath(lti.platform.id),
						grades: gradesLine(lti, platformTokenUrl),
					}
				: null,
			offerOn:
				lti.platform || lti.registration
					? []
					: platforms.map((platform) => ({ id: platform.id, name: platform.name })),
			tool: [
				{ name: "Login URL", value: lti.tool.loginUrl, code: false },
				{ name: "Launch URL", value: lti.tool.launchUrl, code: false },
				{ name: "Public keyset URL", value: lti.tool.jwksUrl, code: false },
			],
			registered: registeredFacts(lti),
			link,
			linkAction: `${path}#register`,
			lmsCourses: lti.contexts.map((c) => ({
				id: c.id,
				title: c.title ?? c.contextId,
				meta: `Last opened or placed on ${longDate(c.updatedAt)}`,
				membersHref: c.membersAvailable
					? `${path}?people=${encodeURIComponent(c.id)}#people`
					: null,
				shown: c.id === shown,
			})),
			members,
			values: result.typed?.do === "save-lti" ? result.typed : registrationValues(lti.registration),
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
