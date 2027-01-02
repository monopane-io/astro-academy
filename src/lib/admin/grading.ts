/**
 * Learners, Grading (/admin/grading): work handed in for a person to grade.
 * The queue, oldest first, with "For you" (work whose activity names the
 * signed-in person as a reviewer), a course and a status; and one hand-in's
 * page, with the work, the person's earlier hand-ins and the grading form.
 *
 * A grade is final: Monopane records it once, and refuses a second one or a
 * grade for work the person has since replaced. Everything the person wrote
 * and every word of feedback is plain text. Grading uses the signed-in
 * person's own token, never the site's key; a viewer sees no form.
 */
import type { PageContext, PageResult } from "../pages";
import { renderText } from "../text";
import { type AdminApi, AdminRequestFailed, type Page, usersById } from "./api";
import { byGuide } from "./content";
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
import { plainReference } from "./plain-words";

export const GRADING_PATH = "/admin/grading";

type Status = "waiting" | "passed" | "not_passed" | "done" | "replaced";

interface ApiHandIn {
	id: string;
	enrollmentId: string;
	activityId: string;
	courseId: string;
	userId: string;
	number: number;
	status: Status;
	text: string | null;
	files: { id: string; name: string; size: number }[];
	result: {
		passed: boolean;
		score: number | null;
		headline: string | null;
		note: string | null;
		generatedBy?: string | null;
	} | null;
	/** The criteria the work is graded by, when it is by a scoring guide. */
	scoringGuide?: unknown;
	gradedBy?: string | null;
	gradedAt: string | null;
	handedInAt: string;
}

interface ApiActivity {
	id: string;
	lessonId: string;
	title: string;
	config: Record<string, unknown>;
}

interface ApiPerson {
	id: string;
	displayName: string | null;
	email: string | null;
	externalId: string;
}

export const STATUS_LABELS: Record<Status, string> = {
	waiting: "Waiting",
	passed: "Passed",
	not_passed: "Not passed",
	done: "Done",
	replaced: "Replaced",
};

export const STATUS_TONES = {
	waiting: "primary",
	passed: "success",
	not_passed: "destructive",
	done: "neutral",
	replaced: "neutral",
} as const;

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(number: number): string {
	const tens = number % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][number % 10] ?? "th");
	return `${number}${suffix}`;
}

const nameOf = (person: ApiPerson | null | undefined) =>
	person
		? person.displayName || person.email || plainReference(person.externalId)
		: "Someone no longer here";

/** The page of one hand-in. */
export const handInHref = (item: Pick<ApiHandIn, "enrollmentId" | "id">) =>
	`${GRADING_PATH}/${item.enrollmentId}/${item.id}`;

/** "7 of 10 points", or null for work graded passed or not. */
export function pointsText(result: ApiHandIn["result"], maxScore: number | null): string | null {
	if (!result || maxScore === null || typeof result.score !== "number") return null;
	return `${Math.round(result.score * maxScore * 100) / 100} of ${maxScore} points`;
}

const maxScoreOf = (config: Record<string, unknown> | undefined) =>
	typeof config?.maxScore === "number" ? config.maxScore : null;

/**
 * How much work waits to be graded, for the menu and the Overview: the
 * count, "100+" past one page, or null when none (or when it cannot be read).
 */
export async function waitingCount(api: AdminApi): Promise<string | null> {
	const page = await api.get<Page<ApiHandIn>>("/hand-ins", { status: "waiting", limit: 100 });
	if (page.data.length === 0) return null;
	return page.hasMore ? "100+" : String(page.data.length);
}

// --- The queue -------------------------------------------------------------------

export interface GradingRow {
	href: string;
	person: string;
	course: string;
	activity: string;
	/** "4 December 2026". */
	handedIn: string;
	/** "2nd try". */
	attempt: string;
	status: Status;
	statusLabel: string;
}

export interface GradingData extends AdminPage {
	rows: GradingRow[];
	filters: {
		mine: string;
		course: string;
		status: string;
		courses: { value: string; label: string }[];
	};
	clearHref: string | null;
	firstHref: string | null;
	moreHref: string | null;
}

const STATUSES = ["waiting", "passed", "not_passed", "replaced"] as const;

export function gradingPage(context: PageContext): Promise<PageResult<GradingData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const mine = asked.get("for") === "me" ? "me" : "";
		const status = STATUSES.find((value) => value === asked.get("status")) ?? "waiting";
		// Two reads whatever the number of courses: each hand-in names its course.
		const [courses, activityList] = await Promise.all([
			api.all<{ id: string; title: string }>("/courses"),
			api.all<ApiActivity>("/activities", { type: "hand_in" }),
		]);
		const activities = new Map(activityList.map((activity) => [activity.id, activity]));
		const courseTitles = new Map(courses.map((item) => [item.id, item.title]));
		const course = courses.find((item) => item.id === asked.get("course"))?.id ?? "";
		const cursor = asked.get("cursor") ?? undefined;
		const page = await api.get<Page<ApiHandIn>>("/hand-ins", {
			status,
			reviewer: mine || undefined,
			courseId: course || undefined,
			limit: 50,
			cursor,
		});
		const people = await usersById<ApiPerson>(
			api,
			page.data.map((item) => item.userId),
		);
		const query = (extra: Record<string, string>) => {
			const params = new URLSearchParams({
				...(mine ? { for: mine } : {}),
				...(course ? { course } : {}),
				...(status !== "waiting" ? { status } : {}),
				...extra,
			});
			const text = params.toString();
			return text ? `${GRADING_PATH}?${text}` : GRADING_PATH;
		};
		return {
			rows: page.data.map((item) => {
				const activity = activities.get(item.activityId);
				return {
					href: handInHref(item),
					person: nameOf(people.get(item.userId)),
					course: courseTitles.get(item.courseId) ?? "A course no longer there",
					activity: activity?.title ?? "An activity no longer there",
					handedIn: longDate(item.handedInAt),
					attempt: `${ordinal(item.number)} try`,
					status: item.status,
					statusLabel: STATUS_LABELS[item.status],
				};
			}),
			filters: {
				mine,
				course,
				status: status === "waiting" ? "" : status,
				courses: courses.map((item) => ({ value: item.id, label: item.title })),
			},
			clearHref: mine || course || status !== "waiting" ? GRADING_PATH : null,
			firstHref: cursor ? query({}) : null,
			moreHref: page.hasMore && page.nextCursor ? query({ cursor: page.nextCursor }) : null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One hand-in -------------------------------------------------------------------

export interface HandInRow {
	href: string;
	number: number;
	attempt: string;
	handedIn: string;
	status: Status;
	statusLabel: string;
	text: string | null;
	files: { name: string; href: string }[];
	/** Once graded: the headline, the points, the feedback, who graded and when. */
	grade: {
		headline: string | null;
		points: string | null;
		note: string;
		by: string;
		on: string;
	} | null;
}

export interface HandInData extends AdminPage {
	person: { name: string; href: string };
	course: string;
	/** `html`: the instructions, as safe HTML. */
	activity: { title: string; html: string };
	handIn: HandInRow;
	/** The person's other hand-ins at this activity, newest first. */
	others: HandInRow[];
	/** The most points, or null for a grade of passed or not; the pass mark. */
	maxScore: number | null;
	passMark: number | null;
	/** The form is shown: the work waits to be graded, here. */
	gradable: boolean;
	/** The work waits, and is graded by a scoring guide, which this page cannot do. */
	byGuide: boolean;
	/** The work the person handed in since, when this one was replaced. */
	newerHref: string | null;
	values: Record<string, string>;
}

/** The most characters of feedback. */
export const FEEDBACK_MAX = 5000;

interface ApiGrader {
	id: string;
	kind: "account" | "local_admin";
	name: string | null;
	email: string | null;
}

/** Who may grade now, a Monopane account or a local admin, or null when it cannot be read. */
const graders = (api: AdminApi) =>
	api
		.get<{ data: ApiGrader[] }>("/hand-ins/graders")
		.then((list) => list.data)
		.catch(() => null);

const graderLabel = (grader: ApiGrader) =>
	grader.name ||
	grader.email ||
	(grader.kind === "account" ? "A Monopane account" : "A local admin");

/** Who graded, in words: by name while they may grade, else said plainly. */
function graderName(id: string | null | undefined, admins: Map<string, string> | null): string {
	if (!id || !admins) return "Someone";
	const known = admins.get(id);
	if (known) return known;
	// A person (an account or a local admin) no longer among those who grade; a key is just "Someone".
	return /^(acc|usr)_/.test(id) ? "Someone who can no longer grade" : "Someone";
}

function handInRow(
	item: ApiHandIn,
	maxScore: number | null,
	admins: Map<string, string> | null,
): HandInRow {
	const href = handInHref(item);
	return {
		href,
		number: item.number,
		attempt: `${ordinal(item.number)} try`,
		handedIn: longDate(item.handedInAt),
		status: item.status,
		statusLabel: STATUS_LABELS[item.status],
		text: item.text,
		files: item.files.map((file) => ({ name: file.name, href: `${href}/${file.id}` })),
		grade: item.result
			? {
					headline: item.result.headline,
					points: pointsText(item.result, maxScore),
					note: item.result.note ?? "",
					by: graderName(item.gradedBy, admins),
					on: item.gradedAt ? longDate(item.gradedAt) : "",
				}
			: null,
	};
}

/** What Monopane's refusal of a grade means, said plainly. */
const GRADE_REFUSALS: Record<string, string> = {
	ALREADY_GRADED:
		"Someone graded this work while you were writing. A grade cannot be changed: their grade and feedback are below.",
	HAND_IN_REPLACED:
		"The person handed in newer work while you were writing, so this one is no longer graded. Grade the newer one.",
};

/** Said instead of Monopane's words; the form stays, with what was written. */
const DROPPED =
	"The person is no longer enrolled in the course, so their work cannot be graded until they are again.";

export function handInPage(context: PageContext): Promise<PageResult<HandInData>> {
	return signedIn(context, async (api, session) => {
		const enrollmentId = encodeURIComponent(context.params.enrollmentId ?? "");
		const handInId = encodeURIComponent(context.params.handInId ?? "");
		const path = `/enrollments/${enrollmentId}/hand-ins/${handInId}`;
		const here = `${GRADING_PATH}/${enrollmentId}/${handInId}`;

		let refusal: string | null = null;
		const result = await handle(context, async (form) => {
			const note = text(form, "note");
			if (!note) {
				throw new AdminRequestFailed(400, "Write the feedback: the person reads it to do better.");
			}
			const points = text(form, "points");
			const passed = text(form, "passed");
			if (!points && !passed) {
				throw new AdminRequestFailed(400, "Give the points, or choose passed or not passed.");
			}
			const headline = text(form, "headline");
			try {
				await api.send("POST", `${path}/grade`, {
					...(points ? { points: Number(points.replace(",", ".")) } : {}),
					...(passed ? { passed: passed === "yes" } : {}),
					note,
					...(headline ? { headline } : {}),
				});
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed) || !failure.code) throw failure;
				if (failure.code === "INVALID_STATE") throw new AdminRequestFailed(409, DROPPED);
				const known = GRADE_REFUSALS[failure.code];
				if (!known) throw failure;
				// The form is gone (the work is graded or replaced): said, and the page as it now is.
				refusal = known;
				return {};
			}
			return go(context, here, "Graded. The person can read the feedback now.");
		});
		if (result instanceof Response) return result;

		const read = await found(context, api.get<ApiHandIn>(path));
		if (read instanceof Response) return read;
		const [history, activities, course, person, admins] = await Promise.all([
			api.all<ApiHandIn>(`/enrollments/${enrollmentId}/activities/${read.activityId}/hand-ins`),
			api.all<ApiActivity>("/activities", { type: "hand_in" }),
			api.get<{ title: string }>(`/courses/${encodeURIComponent(read.courseId)}`).catch(() => null),
			usersById<ApiPerson>(api, [read.userId]).then((found) => found.get(read.userId)),
			graders(api).then(
				(list) => list && new Map(list.map((grader) => [grader.id, graderLabel(grader)])),
			),
		]);
		const activity = activities.find((item) => item.id === read.activityId);
		const config = activity?.config ?? {};
		const maxScore = maxScoreOf(config);
		const guided = read.scoringGuide !== undefined || byGuide(config);
		const newer =
			read.status === "replaced" ? history.find((item) => item.status === "waiting") : null;
		return {
			person: { name: nameOf(person), href: `/admin/users/${read.userId}` },
			course: course?.title ?? "A course no longer there",
			activity: {
				title: activity?.title ?? "An activity no longer there",
				html: renderText(typeof config.instructions === "string" ? config.instructions : ""),
			},
			handIn: handInRow(read, maxScore, admins),
			others: history
				.filter((item) => item.id !== read.id)
				.map((item) => handInRow(item, maxScore, admins)),
			maxScore,
			passMark: typeof config.passMark === "number" ? config.passMark : null,
			gradable: read.status === "waiting" && !guided,
			byGuide: read.status === "waiting" && guided,
			newerHref: newer ? handInHref(newer) : null,
			values: result.typed ?? {},
			done: doneMessage(context),
			error: refusal ?? result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/**
 * A file of a hand-in, for the admin: a redirect to the five-minute address
 * Monopane gives the signed-in person. Nothing is kept on this site.
 */
export async function gradingFile(context: PageContext): Promise<Response> {
	const result = await signedIn<never>(context, async (api) => {
		const enrollmentId = encodeURIComponent(context.params.enrollmentId ?? "");
		const handInId = encodeURIComponent(context.params.handInId ?? "");
		const fileId = encodeURIComponent(context.params.fileId ?? "");
		const file = await found(
			context,
			api.get<{ url: string }>(`/enrollments/${enrollmentId}/hand-ins/${handInId}/files/${fileId}`),
		);
		if (file instanceof Response) return file;
		return new Response(null, { status: 302, headers: { Location: file.url } });
	});
	return result.response ?? new Response("Not found", { status: 404 });
}

export interface ReviewerChoice {
	value: string;
	label: string;
	checked: boolean;
	/** Why it is shown though it is not among those who can grade now. */
	hint?: string;
}

/**
 * Who may be named a hand-in's reviewer: everyone who can grade, Monopane
 * accounts and local admins alike, and anyone named already, ticked. Someone
 * named who can no longer grade is shown as such.
 */
export async function reviewerChoices(api: AdminApi, named: string[]): Promise<ReviewerChoice[]> {
	const list = await graders(api);
	const choices: ReviewerChoice[] = (list ?? []).map((grader) => ({
		value: grader.id,
		label: graderLabel(grader),
		checked: named.includes(grader.id),
	}));
	for (const id of named) {
		if (choices.some((choice) => choice.value === id)) continue;
		choices.push({
			value: id,
			label: "Someone",
			checked: true,
			...(list ? { hint: "can no longer grade" } : {}),
		});
	}
	return choices;
}

/** A person's hand-ins, newest first, for their page: each with its state and its grading page. */
export async function personHandIns(
	api: AdminApi,
	userId: string,
): Promise<
	{ title: string; handedIn: string; status: Status; statusLabel: string; href: string }[]
> {
	const list = await api.all<ApiHandIn>("/hand-ins", { userId });
	// The activities' titles, only when there is a hand-in to name.
	const activities =
		list.length > 0 ? await api.all<ApiActivity>("/activities", { type: "hand_in" }) : [];
	const titles = new Map(activities.map((activity) => [activity.id, activity.title]));
	const newestFirst = [...list].sort((a, b) => b.handedInAt.localeCompare(a.handedInAt));
	return newestFirst.map((item) => ({
		title: `${titles.get(item.activityId) ?? "An activity no longer there"}, ${ordinal(item.number)} try`,
		handedIn: longDate(item.handedInAt),
		status: item.status,
		statusLabel: STATUS_LABELS[item.status],
		href: handInHref(item),
	}));
}
